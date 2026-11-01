import {beforeEach, describe, expect, jest, test} from "@jest/globals";
import Kernel from "../src/kernel";
import DebriderInterface from "../src/debrider/debrider-interface";
import DownloaderInterface from "../src/downloader/downloader-interface";
import WatcherInterface from "../src/watcher/watcher-interface";
import NotifierInterface from "../src/notifier/notifier-interface";
import {mock} from "jest-mock-extended";
import TorrentQueue from "../src/torrent/torrent-queue";
import Torrent from "../src/torrent/torrent";
import TorrentList from "../src/torrent/torrent-list";
import File from "../src/file/file";
import FileList from "../src/file/file-list";
import {DownloadEvent, DownloadFile} from "../src/file/download-file";

jest.useFakeTimers();
jest.spyOn(global, 'setInterval');

describe(Kernel.name, () => {
    let kernel: Kernel
    let debrider: DebriderInterface;
    let downloader: DownloaderInterface;
    let watcher: WatcherInterface;
    let notifier: NotifierInterface;

    beforeEach(() => {
        debrider = mock<DebriderInterface>()
        downloader = mock<DownloaderInterface>()
        watcher = mock<WatcherInterface>()
        notifier = mock<NotifierInterface>()
        kernel = new Kernel(watcher, debrider, downloader, notifier, 1000);
    })


    test('init', () => {
        jest.spyOn(process, 'on')

        kernel.init();

        expect(debrider.initialize).toHaveBeenCalled();
        expect(downloader.initialize).toHaveBeenCalled();
        expect(watcher.initialize).toHaveBeenCalled();
        expect(notifier.initialize).toHaveBeenCalled();
        expect(process.on).toHaveBeenCalledWith('SIGINT', expect.anything());
    })

    test('boot', async () => {
        const torrent: Torrent = mock<Torrent>();
        const file: File = mock<File>();
        const downloadFile: DownloadFile = mock<DownloadFile>()
        const downloadError: Error = mock<Error>()

        watcher.start = (torrentQueue: TorrentQueue) => {
            torrentQueue.push(new TorrentList([torrent]))
        }
        debrider.getDebridedFiles = (t: Torrent) => {
            expect(t).toStrictEqual(torrent);

            return new Promise((resolve) => resolve(new FileList([file])));
        }
        downloader.getDownloadFile = (f: File) => {
            expect(f).toStrictEqual(file);

            return downloadFile
        }
        downloadFile.on = jest.fn((eventName: DownloadEvent, callable: (DownloadFile, ...any) => void) => {
            switch (eventName) {
                case DownloadEvent.START_DOWNLOAD:
                case DownloadEvent.DONE:
                    callable(downloadFile);
                    break;
                case DownloadEvent.ERROR:
                    callable(downloadFile, downloadError)
                    break;
                case DownloadEvent.PROGRESS:
                    callable(downloadFile, 50);
            }
        })

        kernel.boot();

        jest.advanceTimersByTime(1000);
        await Promise.resolve();

        expect(notifier.notifyOnWatch).toHaveBeenCalledWith(torrent)
        expect(notifier.notifyOnDebrid).toHaveBeenCalledWith(file)
        expect(notifier.notifyOnDownloadStart).toHaveBeenCalledWith(downloadFile)
        expect(notifier.notifyOnDownloadProgress).toHaveBeenCalledWith(downloadFile, 50)
        expect(notifier.notifyOnDownloadError).toHaveBeenCalledWith(downloadFile, downloadError)
        expect(notifier.notifyOnDownloadDone).toHaveBeenCalledWith(downloadFile)
        expect(downloadFile.startDownload).toHaveBeenCalled()
        expect(downloadFile.on).toHaveBeenNthCalledWith(1, DownloadEvent.START_DOWNLOAD, expect.anything())
        expect(downloadFile.on).toHaveBeenNthCalledWith(2, DownloadEvent.PROGRESS, expect.anything())
        expect(downloadFile.on).toHaveBeenNthCalledWith(3, DownloadEvent.ERROR, expect.anything())
        expect(downloadFile.on).toHaveBeenNthCalledWith(4, DownloadEvent.DONE, expect.anything())
    })

    test('boot with debrid error', async () => {
        const torrent: Torrent = mock<Torrent>();
        const debridError = new Error('debrid error')
        let torrentQueue: TorrentQueue

        watcher.start = (queue: TorrentQueue) => {
            torrentQueue = queue
            jest.spyOn(queue, 'evacuate')
            queue.push(new TorrentList([torrent]))
        }
        debrider.getDebridedFiles = () => Promise.reject(debridError)

        kernel.boot();

        jest.advanceTimersByTime(1000);
        await Promise.resolve();
        await Promise.resolve();

        expect(notifier.notifyOnTorrentError).toHaveBeenCalledWith(torrent, expect.any(FileList), debridError)
        expect(torrentQueue.evacuate).toHaveBeenCalledWith(torrent)
        expect(downloader.getDownloadFile).not.toHaveBeenCalled()
    })

    test('exit', () => {
        jest.spyOn(process, 'exit').mockImplementation((code?: number): never => {throw new Error()})

        expect(() => {
            kernel.onExit();
        }).toThrow()

        expect(debrider.close).toHaveBeenCalled();
        expect(downloader.close).toHaveBeenCalled();
        expect(watcher.close).toHaveBeenCalled();
        expect(notifier.close).toHaveBeenCalled();
        expect(process.exit).toHaveBeenCalled();
    })
})
