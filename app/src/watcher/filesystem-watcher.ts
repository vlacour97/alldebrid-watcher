import WatcherInterface, {WatcherType} from "./watcher-interface";
import TorrentQueue, {TorrentQueueEvent} from "../torrent/torrent-queue";
import watch from "node-watch";
import * as fs from "fs";
import {FSWatcher} from "fs";
import Torrent from "../torrent/torrent";
import TorrentList from "../torrent/torrent-list";
import TorrentFile from "../torrent/torrent-file";
import Watcher from "./decorator/watcher";
import {ServiceParamFilters, ServiceParamType} from "../dependency-injection/param-provider";

@Watcher(
    WatcherType.FILESYSTEM,
    [
        {
            id: 'TORRENT_FOLDER',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: '/torrents'
        },
        {
            id: 'REMOVE_TORRENT_AFTER_DOWNLOAD',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            filter: ServiceParamFilters.BOOLEAN,
            default: false
        }
    ]
)
export default class FilesystemWatcher implements WatcherInterface {
    private watcher: FSWatcher
    // Other watchers may push torrents in the same queue: only the ones found here are removed
    private readonly watchedTorrents: Set<string> = new Set()

    constructor(
        private readonly torrentPath: string,
        private readonly removeAfterDownload: boolean
    ) {
    }

    initialize(torrentQueue: TorrentQueue): void {
        if (!fs.existsSync(this.torrentPath)){
            fs.mkdirSync(this.torrentPath);
        }

        if (this.removeAfterDownload) {
            torrentQueue.on(TorrentQueueEvent.EVACUATE, (torrent) => {
                if (null === torrent.file || !this.watchedTorrents.delete(torrent.uuid)) {
                    return;
                }

                fs.unlink(torrent.file.fileName, (err) => {
                    if (null !== err) {
                        console.error(err);
                    }
                });
            })
        }
    }

    start(torrentQueue: TorrentQueue): void {
        this.watcher = watch(this.torrentPath, { recursive: true }, (event: any, name: string) => {
            if (event === 'update' && name.match(/\.torrent$/i)) {
                fs.readFile(name, (err, buffer) => {
                    if (err) {
                        console.error(err);
                        return;
                    }

                    const torrent = new Torrent(name, new TorrentFile(name, buffer));

                    this.watchedTorrents.add(torrent.uuid);
                    torrentQueue.push(new TorrentList([torrent]))
                })
            }
        })
    }

    stop(): void {
        this.watcher.close();
    }

    close(): void {
        this.stop();
    }
}
