import WatcherInterface, {WatcherType} from "./watcher-interface";
import Service from "../dependency-injection/decorator/service";
import {ServiceParamFilters, ServiceParamType} from "../dependency-injection/param-provider";
import {ServiceLabel} from "../dependency-injection/app-container";
import TorrentQueue from "../torrent/torrent-queue";
import Container from "../dependency-injection/container";

@Service(
    WatcherStrategy.name,
    [
        {
            id: 'WATCHER_SERVICES',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            filter: ServiceParamFilters.SPLIT_COMMA_SEPARATOR,
            default: [WatcherType.FILESYSTEM]
        },
        {
            id: ServiceLabel.WATCHER,
            type: ServiceParamType.INJECTABLE_SERVICE
        }
    ]
)
export default class WatcherStrategy implements WatcherInterface {
    private watcherList: string[]
    private watcherContainer: Container

    constructor(watcherList: string[], watcherContainer: Container) {
        this.watcherList = watcherList.map(watcherName => watcherName.trim()).filter(watcherName => '' !== watcherName);
        this.watcherContainer = watcherContainer;
    }

    private getWatchers(): WatcherInterface[] {
        return this.watcherList.map(watcherName => {
            const watcher = this.watcherContainer.get(watcherName);

            if (null === watcher) {
                throw new Error(`The watcher "${watcherName}" does not exist (available: ${Object.values(WatcherType).join(', ')})`);
            }

            return watcher;
        });
    }

    initialize(torrentQueue: TorrentQueue): void {
        this.getWatchers().forEach(watcher => watcher.initialize(torrentQueue));
    }

    start(torrentQueue: TorrentQueue): void {
        this.getWatchers().forEach(watcher => watcher.start(torrentQueue));
    }

    stop(): void {
        this.getWatchers().forEach(watcher => watcher.stop());
    }

    close(): void {
        this.getWatchers().forEach(watcher => watcher.close());
    }
}
