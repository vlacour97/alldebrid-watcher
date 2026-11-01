import WatcherInterface, {WatcherType} from "./watcher-interface";
import Watcher from "./decorator/watcher";
import {ServiceParamType} from "../dependency-injection/param-provider";
import TorrentQueue, {TorrentQueueEvent} from "../torrent/torrent-queue";
import Torrent from "../torrent/torrent";
import TorrentFile from "../torrent/torrent-file";
import TorrentList from "../torrent/torrent-list";
import FileList from "../file/file-list";
import {parseMagnet, parseTorrentFile, TorrentMetadata} from "../torrent/torrent-metadata";
import http, {IncomingMessage, Server, ServerResponse} from "http";
import {createHash, randomBytes, timingSafeEqual} from "crypto";
import * as fs from "fs";
import path from "path";
import axios from "axios";

// Versions of qBittorrent 4.6, the last one using the "paused" states expected by the *arr applications
const APP_VERSION = 'v4.6.7'
const WEB_API_VERSION = '2.9.3'

// qBittorrent sends this ETA when it is unknown
const UNKNOWN_ETA = 8640000
const MAX_BODY_SIZE = 20 * 1024 * 1024
const MAX_SESSIONS = 100
// Sub folder of the download folder where the torrents of this watcher are downloaded, one folder per torrent
const DOWNLOAD_SUB_FOLDER = 'qbittorrent'

type TorrentState = 'queuedDL' | 'downloading' | 'pausedUP' | 'error'

type TrackedTorrent = {
    torrent: Torrent,
    hash: string,
    name: string,
    size: number,
    category: string,
    directory: string,
    state: TorrentState,
    progress: number,
    files: string[],
    addedOn: number,
    completionOn: number,
    lastActivity: number
}

type NewTorrent = {
    source: TorrentFile | string,
    metadata: TorrentMetadata
}

type Category = {
    name: string,
    savePath: string
}

type Request = {
    method: string,
    endpoint: string,
    params: URLSearchParams,
    files: {name: string, buffer: Buffer}[]
}

type Response = {
    status: number,
    body: string | object,
    headers?: {[key: string]: string}
}

class HttpError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

const now = (): number => Math.floor(Date.now() / 1000)

const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest()

/**
 * Exposes the subset of the qBittorrent Web API (v2) used by Radarr, Sonarr, Lidarr...
 * so the application can be declared as a qBittorrent download client.
 */
@Watcher(
    WatcherType.QBITTORRENT,
    [
        {
            id: 'QBITTORRENT_HOST',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: '0.0.0.0'
        },
        {
            id: 'QBITTORRENT_PORT',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: 8080
        },
        {
            id: 'QBITTORRENT_USERNAME',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: ''
        },
        {
            id: 'QBITTORRENT_PASSWORD',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: ''
        },
        {
            // Shared with the filesystem downloader: the files reported to the clients are the downloaded ones
            id: 'DOWNLOAD_FOLDER',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: '/downloads'
        }
    ]
)
export default class QbittorrentWatcher implements WatcherInterface {
    private server: Server|null = null
    private torrentQueue: TorrentQueue
    private readonly torrents: Map<string, TrackedTorrent> = new Map()
    private readonly categories: Map<string, Category> = new Map()
    private readonly sessions: Set<string> = new Set()

    constructor(
        private readonly host: string,
        private readonly port: number,
        private readonly username: string,
        private readonly password: string,
        private readonly downloadFolder: string
    ) {
    }

    initialize(torrentQueue: TorrentQueue): void {
        this.torrentQueue = torrentQueue;

        torrentQueue.on(TorrentQueueEvent.PULL, (torrent: Torrent) => {
            this.update(torrent, tracked => tracked.state = 'downloading');
        });
        torrentQueue.on(TorrentQueueEvent.PROGRESS, (torrent: Torrent, progress: number) => {
            // Never report 100% before the end of every download
            this.update(torrent, tracked => tracked.progress = Math.min(progress / 100, 0.999));
        });
        torrentQueue.on(TorrentQueueEvent.DONE, (torrent: Torrent, files: FileList) => {
            this.update(torrent, tracked => {
                tracked.state = 'pausedUP';
                tracked.progress = 1;
                tracked.files = files.map(file => path.basename(file.filename));
                tracked.completionOn = now();
            });
        });
        torrentQueue.on(TorrentQueueEvent.ERROR, (torrent: Torrent) => {
            this.update(torrent, tracked => tracked.state = 'error');
        });
    }

    start(torrentQueue: TorrentQueue): void {
        this.torrentQueue = torrentQueue;
        this.server = http.createServer((request, response) => {
            this.handle(request, response);
        });
        this.server.listen(Number(this.port), this.host, () => {
            console.log(`qBittorrent API listening on http://${this.host}:${this.port}`);
        });
    }

    stop(): void {
        this.server?.close();
        this.server = null;
    }

    close(): void {
        this.stop();
    }

    private update(torrent: Torrent, callback: (tracked: TrackedTorrent) => void): void {
        for (const tracked of this.torrents.values()) {
            if (tracked.torrent.uuid === torrent.uuid) {
                callback(tracked);
                tracked.lastActivity = now();
                return;
            }
        }
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        let result: Response

        try {
            result = await this.route(await this.parseRequest(request), request);
        } catch (error) {
            if (error instanceof HttpError) {
                result = {status: error.status, body: error.message};
            } else {
                console.error(error);
                result = {status: 500, body: 'Internal Server Error'};
            }
        }

        const isJson = 'object' === typeof result.body;

        response.writeHead(result.status, {
            'Content-Type': isJson ? 'application/json' : 'text/plain; charset=UTF-8',
            ...(result.headers ?? {})
        });
        response.end(isJson ? JSON.stringify(result.body) : result.body);
    }

    private async parseRequest(request: IncomingMessage): Promise<Request> {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const params = new URLSearchParams(url.searchParams);
        const files: Request['files'] = [];
        const contentType = request.headers['content-type'] ?? '';

        if ('POST' === request.method && contentType) {
            const body = await this.readBody(request);
            const formData = await new globalThis.Response(new Uint8Array(body), {headers: {'content-type': contentType}}).formData();

            for (const [key, value] of formData.entries()) {
                if ('string' === typeof value) {
                    params.append(key, value);
                } else {
                    files.push({name: value.name, buffer: Buffer.from(await value.arrayBuffer())});
                }
            }
        }

        return {
            method: request.method ?? 'GET',
            endpoint: url.pathname.replace(/^\/api\/v2\//, '').replace(/\/$/, ''),
            params,
            files
        };
    }

    private readBody(request: IncomingMessage): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let size = 0;

            request.on('data', (chunk: Buffer) => {
                size += chunk.length;

                if (size > MAX_BODY_SIZE) {
                    reject(new HttpError(413, 'Payload Too Large'));
                    request.destroy();
                    return;
                }

                chunks.push(chunk);
            });
            request.on('end', () => resolve(Buffer.concat(chunks)));
            request.on('error', reject);
        });
    }

    private async route(request: Request, rawRequest: IncomingMessage): Promise<Response> {
        if ('auth/login' === request.endpoint) {
            return this.login(request);
        }

        if (!this.isAuthenticated(rawRequest)) {
            return {status: 403, body: 'Forbidden'};
        }

        switch (request.endpoint) {
            case 'auth/logout':
                this.sessions.delete(this.getSessionId(rawRequest) ?? '');
                return {status: 200, body: ''};
            case 'app/version':
                return {status: 200, body: APP_VERSION};
            case 'app/webapiVersion':
                return {status: 200, body: WEB_API_VERSION};
            case 'app/preferences':
                return {status: 200, body: this.getPreferences()};
            case 'torrents/info':
                return {status: 200, body: this.getTorrents(request.params)};
            case 'torrents/properties':
                return {status: 200, body: this.getProperties(this.getTrackedTorrent(request.params.get('hash')))};
            case 'torrents/files':
                return {status: 200, body: this.getFiles(this.getTrackedTorrent(request.params.get('hash')))};
            case 'torrents/categories':
                return {status: 200, body: Object.fromEntries(this.categories)};
            case 'torrents/createCategory':
            case 'torrents/editCategory':
                return this.saveCategory(request.params);
            case 'torrents/removeCategories':
                (request.params.get('categories') ?? '').split('\n').forEach(category => this.categories.delete(category));
                return {status: 200, body: ''};
            case 'torrents/setCategory':
                this.getTrackedTorrents(request.params.get('hashes'))
                    .forEach(tracked => tracked.category = request.params.get('category') ?? '');
                return {status: 200, body: ''};
            case 'torrents/add':
                return this.addTorrents(request);
            case 'torrents/delete':
                this.deleteTorrents(request.params.get('hashes'), 'true' === request.params.get('deleteFiles'));
                return {status: 200, body: ''};
            // Actions with no meaning for a debrider, accepted to keep the clients happy
            case 'torrents/setShareLimits':
            case 'torrents/topPrio':
            case 'torrents/bottomPrio':
            case 'torrents/increasePrio':
            case 'torrents/decreasePrio':
            case 'torrents/setForceStart':
            case 'torrents/pause':
            case 'torrents/resume':
            case 'torrents/stop':
            case 'torrents/start':
            case 'torrents/recheck':
            case 'torrents/addTags':
            case 'torrents/removeTags':
                return {status: 200, body: ''};
            default:
                return {status: 404, body: 'Not Found'};
        }
    }

    private isAuthEnabled(): boolean {
        return '' !== this.username || '' !== this.password;
    }

    private getSessionId(request: IncomingMessage): string|null {
        const cookie = (request.headers.cookie ?? '')
            .split(';')
            .map(part => part.trim())
            .find(part => part.startsWith('SID='));

        return cookie ? cookie.slice('SID='.length) : null;
    }

    private isAuthenticated(request: IncomingMessage): boolean {
        if (!this.isAuthEnabled()) {
            return true;
        }

        const sessionId = this.getSessionId(request);

        return null !== sessionId && this.sessions.has(sessionId);
    }

    private login(request: Request): Response {
        const username = request.params.get('username') ?? '';
        const password = request.params.get('password') ?? '';

        // Compare hashes to keep a constant time comparison whatever the input length
        const isValid = timingSafeEqual(sha256(username), sha256(this.username))
            && timingSafeEqual(sha256(password), sha256(this.password));

        if (this.isAuthEnabled() && !isValid) {
            return {status: 200, body: 'Fails.'};
        }

        const sessionId = randomBytes(24).toString('hex');

        this.sessions.add(sessionId);

        if (this.sessions.size > MAX_SESSIONS) {
            this.sessions.delete(this.sessions.values().next().value as string);
        }

        return {
            status: 200,
            body: 'Ok.',
            headers: {'Set-Cookie': `SID=${sessionId}; HttpOnly; SameSite=Strict; path=/`}
        };
    }

    private getPreferences(): object {
        return {
            save_path: this.getSavePath(),
            temp_path_enabled: false,
            max_ratio_enabled: false,
            max_ratio: -1,
            max_seeding_time_enabled: false,
            max_seeding_time: -1,
            max_inactive_seeding_time_enabled: false,
            max_inactive_seeding_time: -1,
            max_ratio_act: 0,
            queueing_enabled: false,
            dht: true
        };
    }

    private getTrackedTorrent(hash: string|null): TrackedTorrent {
        const tracked = this.torrents.get((hash ?? '').toLowerCase());

        if (undefined === tracked) {
            throw new HttpError(404, 'Not Found');
        }

        return tracked;
    }

    private getTrackedTorrents(hashes: string|null): TrackedTorrent[] {
        if ('all' === hashes) {
            return [...this.torrents.values()];
        }

        return (hashes ?? '')
            .split('|')
            .map(hash => this.torrents.get(hash.trim().toLowerCase()))
            .filter((tracked): tracked is TrackedTorrent => undefined !== tracked);
    }

    private getSavePath(): string {
        return path.join(this.downloadFolder, DOWNLOAD_SUB_FOLDER);
    }

    // Folder of the torrent: must differ from the save path for the *arr applications to import it
    private getContentPath(tracked: TrackedTorrent): string {
        return path.join(this.getSavePath(), tracked.directory);
    }

    private getFileSize(tracked: TrackedTorrent, fileName: string): number {
        try {
            return fs.statSync(path.join(this.getContentPath(tracked), fileName)).size;
        } catch {
            return 0;
        }
    }

    // One folder per torrent named after it, the *arr applications parse its name on import
    private getDirectory(metadata: TorrentMetadata): string {
        const name = [...metadata.name]
            .map(character => character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character) ? '_' : character)
            .join('')
            .replace(/^[\s.]+|[\s.]+$/g, '')
            || metadata.hash;
        const isUsed = [...this.torrents.values()].some(tracked => tracked.directory === name);

        return isUsed ? `${name} (${metadata.hash.slice(0, 8)})` : name;
    }

    private getTorrents(params: URLSearchParams): object[] {
        const category = params.get('category');
        const hashes = params.get('hashes');
        const trackedTorrents = null === hashes ? [...this.torrents.values()] : this.getTrackedTorrents(hashes);

        return trackedTorrents
            .filter(tracked => null === category || tracked.category === category)
            .map(tracked => ({
                hash: tracked.hash,
                name: tracked.name,
                size: tracked.size,
                total_size: tracked.size,
                amount_left: Math.round(tracked.size * (1 - tracked.progress)),
                progress: tracked.progress,
                eta: 'pausedUP' === tracked.state ? 0 : UNKNOWN_ETA,
                state: tracked.state,
                category: tracked.category,
                tags: '',
                save_path: this.getSavePath(),
                content_path: this.getContentPath(tracked),
                added_on: tracked.addedOn,
                completion_on: tracked.completionOn,
                last_activity: tracked.lastActivity,
                dlspeed: 0,
                upspeed: 0,
                ratio: 0,
                // Seeding is done by the debrider: the torrent can be removed as soon as it is downloaded
                ratio_limit: 0,
                seeding_time: 0,
                seeding_time_limit: -2,
                inactive_seeding_time_limit: -2
            }));
    }

    private getProperties(tracked: TrackedTorrent): object {
        return {
            hash: tracked.hash,
            name: tracked.name,
            save_path: this.getSavePath(),
            total_size: tracked.size,
            addition_date: tracked.addedOn,
            completion_date: tracked.completionOn || -1,
            seeding_time: 0,
            share_ratio: 0
        };
    }

    private getFiles(tracked: TrackedTorrent): object[] {
        return tracked.files.map((fileName, index) => ({
            index,
            name: `${tracked.directory}/${fileName}`,
            size: this.getFileSize(tracked, fileName),
            progress: 1,
            priority: 1
        }));
    }

    private saveCategory(params: URLSearchParams): Response {
        const name = params.get('category') ?? '';

        if ('' === name.trim()) {
            return {status: 400, body: 'Invalid category name'};
        }

        this.categories.set(name, {name, savePath: params.get('savePath') ?? ''});

        return {status: 200, body: ''};
    }

    private async addTorrents(request: Request): Promise<Response> {
        const category = request.params.get('category') ?? '';
        const sources: (() => Promise<NewTorrent>)[] = [
            ...request.files.map(file => async () => this.createTorrentFromFile(file.buffer)),
            ...(request.params.get('urls') ?? '')
                .split('\n')
                .map(url => url.trim())
                .filter(url => '' !== url)
                .map(url => async () => this.createTorrentFromUrl(url))
        ];

        let added = 0;

        for (const source of sources) {
            try {
                const {source: torrentSource, metadata} = await source();

                if (this.torrents.has(metadata.hash)) {
                    console.log(`The torrent "${metadata.name}" is already tracked`);
                    continue;
                }

                const directory = this.getDirectory(metadata);
                const torrent = new Torrent(metadata.name, torrentSource, path.join(DOWNLOAD_SUB_FOLDER, directory));

                this.torrents.set(metadata.hash, {
                    torrent,
                    ...metadata,
                    category,
                    directory,
                    state: 'queuedDL',
                    progress: 0,
                    files: [],
                    addedOn: now(),
                    completionOn: 0,
                    lastActivity: now()
                });
                this.torrentQueue.push(new TorrentList([torrent]));
                added++;
            } catch (error) {
                console.error(`Unable to add a torrent: ${(error as Error).message}`);
            }
        }

        if (0 === added) {
            return {status: 200, body: 'Fails.'};
        }

        if (category && !this.categories.has(category)) {
            this.categories.set(category, {name: category, savePath: ''});
        }

        return {status: 200, body: 'Ok.'};
    }

    private createTorrentFromFile(buffer: Buffer): NewTorrent {
        const metadata = parseTorrentFile(buffer);
        // The file name is only used for the upload to the debrider
        const fileName = metadata.name.replace(/[\\/:*?"<>|]/g, '_') + '.torrent';

        return {source: new TorrentFile(fileName, buffer), metadata};
    }

    private async createTorrentFromUrl(url: string): Promise<NewTorrent> {
        if (url.startsWith('magnet:')) {
            const metadata = parseMagnet(url);

            return {source: url, metadata};
        }

        if (!/^https?:\/\//i.test(url)) {
            throw new Error(`Unsupported url "${url}"`);
        }

        const response = await axios.get(url, {responseType: 'arraybuffer', maxContentLength: MAX_BODY_SIZE});

        return this.createTorrentFromFile(Buffer.from(response.data));
    }

    private deleteTorrents(hashes: string|null, deleteFiles: boolean): void {
        for (const tracked of this.getTrackedTorrents(hashes)) {
            this.torrents.delete(tracked.hash);

            // A torrent not yet processed is removed from the queue, a processing one goes to its end
            if ('queuedDL' === tracked.state) {
                this.torrentQueue.evacuate(tracked.torrent);
            }

            if (deleteFiles) {
                fs.rm(this.getContentPath(tracked), {recursive: true, force: true}, (error) => {
                    if (error) {
                        console.error(error);
                    }
                });
            }
        }
    }
}
