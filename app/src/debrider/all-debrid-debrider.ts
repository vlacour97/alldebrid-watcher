import DebriderInterface, {DebriderType} from "./debrider-interface";
import Torrent from "../torrent/torrent";
import File from "../file/file";
import FileList from "../file/file-list";
import Debrider from "./decorator/debrider";
import {ServiceParamFilters, ServiceParamType} from "../dependency-injection/param-provider";
import AllDebridClient, {MagnetType, UnlockFile} from "./all-debrid/all-debrid-client";
import TorrentQueue, {TorrentQueueEvent} from "../torrent/torrent-queue";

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
                }
                delete this.magnetMapping[torrent.uuid];
            }

        })
    }

    private async putTorrent(torrent: Torrent): Promise<null|number> {
        let torrentId: number

        if (null !== torrent.file) {
            torrentId = await this.client.putTorrentFile(torrent.file.buffer, torrent.file.fileName)
        } else {
            torrentId = await this.client.putMagnet(torrent.magnet)
        }

        return torrentId
    }

    private filterLinks (links: MagnetType[]): MagnetType[] {
        // If no extensions are specified, return all links
        if (this.authorizedExtensions === null || this.authorizedExtensions.length === 0 || (this.authorizedExtensions.length === 1 && this.authorizedExtensions[0] === '')) {
            return links
        } else {
            return links.filter(data => {
                return data.filename.match(new RegExp('\\.(' + this.authorizedExtensions.join('|') + ')$'))
            })
        }
    }

    getDebridedFiles(torrent: Torrent): Promise<FileList> {
        return new Promise(async (resolve) => {
            const magnetId = await this.putTorrent(torrent);

            let torrentLinks: MagnetType[]|null = null;
            let attempts = 0;

            while (null === torrentLinks && attempts < 300) {  // Max 5 minutes (300 * 1000ms)
                torrentLinks = await this.client.getTorrentLinks(magnetId);
                attempts++;

                if (null === torrentLinks) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
            }

            if (null === torrentLinks) {
                resolve(new FileList());  // Return empty list
                return;
            }

            const filteredLinks = this.filterLinks(torrentLinks);

            const files = new FileList();

            for (const magnetType of filteredLinks) {
                try {
                    const unlockFile: UnlockFile = await this.client.getUnlockFile(magnetType.link);
                    if (!unlockFile) {
                        continue;
                    }
                    // Use the original filename with path structure, but the unlocked link
                    files.add(new File(unlockFile.link, magnetType.filename));
                } catch (error) {
                    // Silently skip failed unlocks
                }
            }

            this.magnetMapping[torrent.uuid] = magnetId;

            resolve(files);
        })
    }

    close(): void {
    }
}
