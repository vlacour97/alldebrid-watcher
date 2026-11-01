import TorrentQueue from "../torrent/torrent-queue";

export enum WatcherType {
    FILESYSTEM = 'filesystem',
    QBITTORRENT = 'qbittorrent'
}

export default interface WatcherInterface {
    initialize(torrentQueue: TorrentQueue): void
    start(torrentQueue: TorrentQueue): void
    stop(): void
    close(): void
}
