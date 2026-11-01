import DebriderInterface, {DebriderType} from "./debrider-interface";
import Torrent from "../torrent/torrent";
import File from "../file/file";
import FileList from "../file/file-list";
import Debrider from "./decorator/debrider";
import {ServiceParamFilters, ServiceParamType} from "../dependency-injection/param-provider";
import AllDebridClient, {MagnetType, UnlockFile} from "./all-debrid/all-debrid-client";
import TorrentQueue, {TorrentQueueEvent} from "../torrent/torrent-queue";
import path from "path";

@Debrider(
    DebriderType.ALL_DEBRID,
    [
        {
            id: 'ALLDEBRID_TOKEN',
            type: ServiceParamType.ENVIRONMENT_VARIABLE
        },
        {
            id: 'AUTHORIZED_EXTENSIONS',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            filter: ServiceParamFilters.SPLIT_COMMA_SEPARATOR,
            default: null
        },
        {
            id: 'CLEAN_MAGNETS_AFTER_DOWNLOAD',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            filter: ServiceParamFilters.BOOLEAN,
            default: false
        },
        {
            id: AllDebridClient.name,
            type: ServiceParamType.INJECTABLE_SERVICE
        }
    ]
)
export default class AllDebridDebrider implements DebriderInterface {
    private readonly token: string
    private readonly authorizedExtensions: string[]|null
    private readonly clearMagnetAfterDownload: boolean
    private readonly client: AllDebridClient
    private readonly magnetMapping: {[key: string]: number} = {}

    constructor(token: string, authorizedExtensions: string[]|null, clearMagnetAfterDownload: boolean, client: AllDebridClient) {
        this.token = token;
        this.authorizedExtensions = authorizedExtensions;
        this.clearMagnetAfterDownload = clearMagnetAfterDownload;
        this.client = client;
    }

    initialize(torrentQueue: TorrentQueue): void {
        this.client.apiKey = this.token;

        torrentQueue.on(TorrentQueueEvent.EVACUATE, (torrent) => {
            if (undefined !== this.magnetMapping[torrent.uuid]) {
                if (this.clearMagnetAfterDownload) {
                    this.client.removeMagnet(this.magnetMapping[torrent.uuid])
                        .catch((error: Error) => console.error(`Unable to remove the magnet of "${torrent.name}": ${error.message}`))
                }
                delete this.magnetMapping[torrent.uuid];
            }

        })
    }

    private async putTorrent(torrent: Torrent): Promise<number> {
        if (null !== torrent.file) {
            return this.client.putTorrentFile(torrent.file.buffer, path.basename(torrent.file.fileName))
        }

        return this.client.putMagnet(torrent.magnet)
    }

    private filterLinks (links: MagnetType[]): string[] {
        if (this.authorizedExtensions === null) {
            return links.map(data => data.link)
        } else {
            return links.filter(data => {
                const extension = path.extname(data.filename).slice(1).toLowerCase()

                return this.authorizedExtensions.some(authorized => authorized.trim().toLowerCase() === extension)
            }).map(data => data.link)
        }
    }

    async getDebridedFiles(torrent: Torrent): Promise<FileList> {
        const magnetId = await this.putTorrent(torrent);

        // Registered before polling so the magnet is cleaned even if the debrid fails
        this.magnetMapping[torrent.uuid] = magnetId;

        let torrentLinks: MagnetType[]|null = await this.client.getTorrentLinks(magnetId);

        while (null === torrentLinks) {
            await new Promise(resolve => setTimeout(resolve, 1000));

            torrentLinks = await this.client.getTorrentLinks(magnetId);
        }

        const links: string[] = this.filterLinks(torrentLinks);

        if (0 === links.length) {
            throw new Error(`No debrided file of "${torrent.name}" matches the authorized extensions`)
        }

        const files = new FileList();

        for (const link of links) {
            const unlockFile: UnlockFile = await this.client.getUnlockFile(link);

            files.add(new File(unlockFile.link, unlockFile.filename));
        }

        return files;
    }

    close(): void {
    }
}
