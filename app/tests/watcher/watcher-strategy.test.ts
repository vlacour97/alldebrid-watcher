import {beforeEach, describe, expect, jest, test} from "@jest/globals";
import Container from "../../src/dependency-injection/container";
import {mock} from "jest-mock-extended";
import WatcherStrategy from "../../src/watcher/watcher-strategy";
import WatcherInterface from "../../src/watcher/watcher-interface";
import TorrentQueue from "../../src/torrent/torrent-queue";

describe(WatcherStrategy.name, () => {
    let container: Container;
    let watcher: WatcherStrategy;

    beforeEach(() => {
        container = mock<Container>();
        watcher = new WatcherStrategy(['toto'], container)
    })

    test('initialize', () => {
        const subWatcher: WatcherInterface = mock<WatcherInterface>();
        const torrentQueue: TorrentQueue = mock<TorrentQueue>();

        jest.spyOn(container, 'get').mockReturnValue(subWatcher)

        watcher.initialize(torrentQueue);

        expect(container.get).toHaveBeenCalledWith('toto');
        expect(subWatcher.initialize).toHaveBeenCalledWith(torrentQueue);
    })

    test('getDebridedFiles', () => {
        const subWatcher: WatcherInterface = mock<WatcherInterface>();
        const torrentQueue: TorrentQueue = mock<TorrentQueue>();

        jest.spyOn(container, 'get').mockReturnValue(subWatcher)

        watcher.start(torrentQueue);

        expect(container.get).toHaveBeenCalledWith('toto');
        expect(subWatcher.start).toHaveBeenCalled()
    })

    test('stop', () => {
        const subWatcher: WatcherInterface = mock<WatcherInterface>();

        jest.spyOn(container, 'get').mockReturnValue(subWatcher)

        watcher.stop();

        expect(container.get).toHaveBeenCalledWith('toto');
        expect(subWatcher.stop).toHaveBeenCalled()
    })

    test('multiple watchers', () => {
        const subWatcher1: WatcherInterface = mock<WatcherInterface>();
        const subWatcher2: WatcherInterface = mock<WatcherInterface>();
        const torrentQueue: TorrentQueue = mock<TorrentQueue>();

        watcher = new WatcherStrategy(['filesystem', ' qbittorrent', ''], container)
        jest.spyOn(container, 'get').mockImplementation((name: string) => 'filesystem' === name ? subWatcher1 : subWatcher2)

        watcher.start(torrentQueue);

        expect(container.get).toHaveBeenCalledWith('filesystem');
        expect(container.get).toHaveBeenCalledWith('qbittorrent');
        expect(subWatcher1.start).toHaveBeenCalledWith(torrentQueue)
        expect(subWatcher2.start).toHaveBeenCalledWith(torrentQueue)
    })

    test('unknown watcher', () => {
        jest.spyOn(container, 'get').mockReturnValue(null)

        expect(() => watcher.initialize(mock<TorrentQueue>())).toThrow('The watcher "toto" does not exist');
    })

    test('close', () => {
        const subWatcher: WatcherInterface = mock<WatcherInterface>();

        jest.spyOn(container, 'get').mockReturnValue(subWatcher)

        watcher.close();

        expect(container.get).toHaveBeenCalledWith('toto');
        expect(subWatcher.close).toHaveBeenCalled()
    })
})
