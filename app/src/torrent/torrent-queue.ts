import TorrentList from "./torrent-list";
import Torrent from "./torrent";
import EventEmitter from "events";
import FileList from "../file/file-list";

export enum TorrentQueueEvent {
    PUSH = 'push',
    PULL = 'pull',
    PROGRESS = 'progress',
    DONE = 'done',
    // Not 'error': EventEmitter throws when an 'error' event has no listener
    ERROR = 'fail',
    EVACUATE = 'evacuate'
}

export default class TorrentQueue {
    private readonly outputSize: number;
    private torrentReady: TorrentList = new TorrentList();
    private torrentProcess: TorrentList = new TorrentList();
    private eventEmitter: EventEmitter

    constructor() {
        this.eventEmitter = new EventEmitter();
    }

    push (torrents: TorrentList) {
        torrents.forEach((torrent) => {
            this.torrentReady.add(torrent);
            this.eventEmitter.emit(TorrentQueueEvent.PUSH, torrent);
        });
    }

    pull () {
        const torrent = this.torrentReady.get(0)

        if (null === torrent) {
            return null;
        }

        this.torrentReady.removeByTorrent(torrent)
        this.torrentProcess.add(torrent)
        this.eventEmitter.emit(TorrentQueueEvent.PULL, torrent);

        return torrent;
    }

    progress (torrent: Torrent, progress: number) {
        this.eventEmitter.emit(TorrentQueueEvent.PROGRESS, torrent, progress);
    }

    complete (torrent: Torrent, files: FileList) {
        this.eventEmitter.emit(TorrentQueueEvent.DONE, torrent, files);
        this.evacuate(torrent);
    }

    fail (torrent: Torrent, error: Error) {
        this.eventEmitter.emit(TorrentQueueEvent.ERROR, torrent, error);
        this.evacuate(torrent);
    }

    evacuate (torrent: Torrent) {
        this.torrentReady.removeByTorrent(torrent);
        this.torrentProcess.removeByTorrent(torrent);
        this.eventEmitter.emit(TorrentQueueEvent.EVACUATE, torrent);
    }

    on (event: TorrentQueueEvent, callback: (torrent: Torrent, ...args: any[]) => void): void {
        this.eventEmitter.on(event, callback);
    }
}
