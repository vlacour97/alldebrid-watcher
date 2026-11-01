import {afterEach, beforeEach, describe, expect, jest, test} from "@jest/globals";
import QbittorrentWatcher from "../../src/watcher/qbittorrent-watcher";
import TorrentQueue from "../../src/torrent/torrent-queue";
import Torrent from "../../src/torrent/torrent";
import TorrentList from "../../src/torrent/torrent-list";
import FileList from "../../src/file/file-list";
import File from "../../src/file/file";
import {AddressInfo} from "net";
import {Server} from "http";
import {createHash} from "crypto";
import * as fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";

const info = 'd6:lengthi1024e4:name9:movie.mkv12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae'
const torrentFile = Buffer.from(`d8:announce14:http://tracker4:info${info}e`, 'latin1')
const torrentHash = createHash('sha1').update(Buffer.from(info, 'latin1')).digest('hex')
const magnetHash = '2f391516f159656f7a055ac53a330643f5a861e3'
const magnet = `magnet:?xt=urn:btih:${magnetHash.toUpperCase()}&dn=Magnet+movie&tr=http%3A%2F%2Ftracker`

describe(QbittorrentWatcher.name, () => {
    let watcher: QbittorrentWatcher;
    let torrentQueue: TorrentQueue;
    let downloadFolder: string;
    let baseUrl: string;
    let cookie = '';

    const start = async (username = '', password = '') => {
        watcher = new QbittorrentWatcher('127.0.0.1', 0, username, password, downloadFolder);
        watcher.initialize(torrentQueue);
        watcher.start(torrentQueue);

        // @ts-ignore
        const server: Server = watcher.server;
        await new Promise(resolve => server.listening ? resolve(null) : server.once('listening', resolve));
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/`;
    }

    const call = async (endpoint: string, body?: Record<string, string> | FormData) => {
        let requestBody: FormData | URLSearchParams | undefined = undefined;

        if (body instanceof FormData) {
            requestBody = body;
        } else if (undefined !== body) {
            requestBody = new URLSearchParams(body);
        }

        const response = await fetch(baseUrl + endpoint, {
            method: undefined === body ? 'GET' : 'POST',
            headers: cookie ? {cookie} : {},
            body: requestBody
        });
        const text = await response.text();

        return {status: response.status, text, json: () => JSON.parse(text), headers: response.headers};
    }

    const addTorrentFile = (category = 'radarr') => {
        const form = new FormData();
        form.append('torrents', new Blob([new Uint8Array(torrentFile)]), 'release.torrent');
        form.append('category', category);
        form.append('paused', 'false');

        return call('torrents/add', form);
    }

    const getTorrent = async (hash: string) => (await call(`torrents/info?hashes=${hash}`)).json()[0];

    const capturePushedTorrents = (): Torrent[] => {
        const pushedTorrents: Torrent[] = [];

        jest.spyOn(torrentQueue, 'push').mockImplementation((list: TorrentList) => {
            list.forEach((torrent: Torrent) => pushedTorrents.push(torrent));
        });

        return pushedTorrents;
    }

    beforeEach(() => {
        torrentQueue = new TorrentQueue();
        downloadFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'qbittorrent-watcher-'));
        cookie = '';
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    })

    afterEach(() => {
        watcher.close();
        fs.rmSync(downloadFolder, {recursive: true, force: true});
        jest.restoreAllMocks();
    })

    test('authentication', async () => {
        await start('admin', 'secret');

        expect((await call('app/webapiVersion')).status).toEqual(403);
        expect((await call('auth/login', {username: 'admin', password: 'wrong'})).text).toEqual('Fails.');

        const login = await call('auth/login', {username: 'admin', password: 'secret'});
        expect(login.text).toEqual('Ok.');
        cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];

        expect((await call('app/webapiVersion')).text).toEqual('2.9.3');
        expect((await call('app/version')).text).toEqual('v4.6.7');

        await call('auth/logout', {});
        expect((await call('app/version')).status).toEqual(403);
    })

    test('without authentication', async () => {
        await start();

        expect((await call('auth/login', {username: 'any', password: 'any'})).text).toEqual('Ok.');
        expect((await call('app/preferences')).json()).toEqual(expect.objectContaining({save_path: path.join(downloadFolder, 'qbittorrent'), dht: true}));
        expect((await call('unknown/endpoint')).status).toEqual(404);
    })

    test('categories', async () => {
        await start();

        expect((await call('torrents/createCategory', {category: 'radarr', savePath: ''})).status).toEqual(200);
        expect((await call('torrents/createCategory', {category: ' '})).status).toEqual(400);
        expect((await call('torrents/categories')).json()).toEqual({radarr: {name: 'radarr', savePath: ''}});
    })

    test('add a torrent file and follow it until completion', async () => {
        await start();
        const pushedTorrents = capturePushedTorrents();

        expect((await addTorrentFile()).text).toEqual('Ok.');
        expect(pushedTorrents).toHaveLength(1);
        expect(pushedTorrents[0].name).toEqual('movie.mkv');
        expect(pushedTorrents[0].file?.fileName).toEqual('movie.mkv.torrent');
        expect(pushedTorrents[0].file?.buffer).toEqual(torrentFile);
        expect(pushedTorrents[0].downloadDirectory).toEqual(path.join('qbittorrent', 'movie.mkv'));

        expect(await getTorrent(torrentHash)).toEqual(expect.objectContaining({
            hash: torrentHash, name: 'movie.mkv', size: 1024, category: 'radarr', state: 'queuedDL', progress: 0
        }));
        expect((await call('torrents/info?category=sonarr')).json()).toEqual([]);
        expect(Object.keys((await call('torrents/categories')).json())).toEqual(['radarr']);

        const torrent = pushedTorrents[0];
        // @ts-ignore
        torrentQueue.eventEmitter.emit('pull', torrent);
        expect((await getTorrent(torrentHash)).state).toEqual('downloading');

        torrentQueue.progress(torrent, 50);
        expect((await getTorrent(torrentHash)).progress).toEqual(0.5);

        const torrentFolder = path.join(downloadFolder, 'qbittorrent', 'movie.mkv');
        const otherFile = path.join(downloadFolder, 'movie.mkv');
        fs.mkdirSync(torrentFolder, {recursive: true});
        fs.writeFileSync(path.join(torrentFolder, 'small.nfo'), 'a');
        fs.writeFileSync(path.join(torrentFolder, 'movie.mkv'), 'abcdef');
        // File with the same name downloaded by another watcher
        fs.writeFileSync(otherFile, 'other');
        torrentQueue.complete(torrent, new FileList([new File('http://link/1', 'small.nfo'), new File('http://link/2', 'movie.mkv')]));

        expect(await getTorrent(torrentHash)).toEqual(expect.objectContaining({
            state: 'pausedUP', progress: 1, eta: 0, save_path: path.join(downloadFolder, 'qbittorrent'), content_path: torrentFolder, ratio_limit: 0
        }));
        expect((await call(`torrents/properties?hash=${torrentHash.toUpperCase()}`)).json()).toEqual(expect.objectContaining({save_path: path.join(downloadFolder, 'qbittorrent')}));
        expect((await call(`torrents/files?hash=${torrentHash}`)).json()).toEqual([
            expect.objectContaining({name: 'movie.mkv/small.nfo', size: 1}),
            expect.objectContaining({name: 'movie.mkv/movie.mkv', size: 6}),
        ]);

        expect((await call('torrents/delete', {hashes: torrentHash, deleteFiles: 'true'})).status).toEqual(200);
        await new Promise(resolve => setTimeout(resolve, 100));

        expect(fs.existsSync(torrentFolder)).toBe(false);
        expect(fs.existsSync(otherFile)).toBe(true);
        expect((await call(`torrents/properties?hash=${torrentHash}`)).status).toEqual(404);
    })

    test('add magnets and reject duplicates', async () => {
        await start();
        const pushedTorrents = capturePushedTorrents();

        expect((await call('torrents/add', {urls: magnet, category: 'radarr'})).text).toEqual('Ok.');
        expect((await call('torrents/add', {urls: magnet})).text).toEqual('Fails.');
        expect(pushedTorrents).toHaveLength(1);
        expect(pushedTorrents[0].magnet).toEqual(magnet);
        expect(await getTorrent(magnetHash)).toEqual(expect.objectContaining({name: 'Magnet movie', state: 'queuedDL'}));
    })

    test('torrents with the same name get their own folder', async () => {
        await start();
        const pushedTorrents = capturePushedTorrents();

        await addTorrentFile();
        await call('torrents/add', {urls: `magnet:?xt=urn:btih:${magnetHash}&dn=movie.mkv`});
        await call('torrents/add', {urls: 'magnet:?xt=urn:btih:1111111111111111111111111111111111111111&dn=..%2F..%2Fetc%3A'});

        expect(pushedTorrents.map(torrent => torrent.downloadDirectory)).toEqual([
            path.join('qbittorrent', 'movie.mkv'),
            path.join('qbittorrent', 'movie.mkv (2f391516)'),
            path.join('qbittorrent', '_.._etc_'),
        ]);
        expect((await getTorrent(magnetHash)).content_path).toEqual(path.join(downloadFolder, 'qbittorrent', 'movie.mkv (2f391516)'));
    })

    test('add a torrent from an url', async () => {
        await start();
        capturePushedTorrents();
        // @ts-ignore
        jest.spyOn(axios, 'get').mockResolvedValue({data: torrentFile});

        expect((await call('torrents/add', {urls: 'https://indexer/release.torrent'})).text).toEqual('Ok.');
        expect(axios.get).toHaveBeenCalledWith('https://indexer/release.torrent', expect.objectContaining({responseType: 'arraybuffer'}));
        expect((await getTorrent(torrentHash)).name).toEqual('movie.mkv');
    })

    test('reject invalid torrents', async () => {
        await start();
        const form = new FormData();
        form.append('torrents', new Blob(['not a torrent']), 'release.torrent');

        expect((await call('torrents/add', form)).text).toEqual('Fails.');
        expect((await call('torrents/add', {urls: 'ftp://server/file.torrent'})).text).toEqual('Fails.');
        expect((await call('torrents/info')).json()).toEqual([]);
    })

    test('failed torrent', async () => {
        await start();
        const pushedTorrents = capturePushedTorrents();

        await addTorrentFile();
        torrentQueue.fail(pushedTorrents[0], new Error('debrid error'));

        expect((await getTorrent(torrentHash)).state).toEqual('error');
    })

    test('delete a queued torrent removes it from the queue', async () => {
        await start();
        jest.spyOn(torrentQueue, 'evacuate');

        await addTorrentFile();
        await call('torrents/delete', {hashes: 'all', deleteFiles: 'false'});

        expect(torrentQueue.evacuate).toHaveBeenCalledWith(expect.objectContaining({name: 'movie.mkv'}));
        expect(torrentQueue.pull()).toBeNull();
        expect((await call('torrents/info')).json()).toEqual([]);
    })

    test('no-op actions', async () => {
        await start();

        for (const endpoint of ['torrents/setShareLimits', 'torrents/topPrio', 'torrents/setForceStart', 'torrents/setCategory']) {
            expect((await call(endpoint, {hashes: torrentHash})).status).toEqual(200);
        }
    })
})
