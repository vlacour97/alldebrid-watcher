import {beforeEach, describe, expect, jest, test} from "@jest/globals";
import AllDebridDebrider from "../../src/debrider/all-debrid-debrider";
import AllDebridClient, {MagnetType, UnlockFile} from "../../src/debrider/all-debrid/all-debrid-client";
import {mock} from "jest-mock-extended";
import Torrent from "../../src/torrent/torrent";
import TorrentFile from "../../src/torrent/torrent-file";
import * as Buffer from "buffer";
import FileList from "../../src/file/file-list";
import TorrentQueue from "../../src/torrent/torrent-queue";
import TorrentList from "../../src/torrent/torrent-list";

describe(AllDebridDebrider, () => {
    let debrider: AllDebridDebrider;
    let client: AllDebridClient;
    let torrentQueue: TorrentQueue;

    beforeEach(() => {
        client = mock<AllDebridClient>();
        jest.spyOn(client, 'removeMagnet').mockResolvedValue(undefined);
        torrentQueue = new TorrentQueue();
        debrider = new AllDebridDebrider('token', ['mkv', 'avi'], true, client)
    })

    test('initialize', () => {
        debrider.initialize(torrentQueue)

        expect(client).toHaveProperty('apiKey', 'token')
    })

    test('initialize with finish torrent', async () => {
        const torrent: Torrent = mock<Torrent>()
        const torrentFile: TorrentFile = mock<TorrentFile>()
        const torrentBuffer: Buffer = mock<Buffer>()

        // @ts-ignore
        torrent.file = torrentFile;
        // @ts-ignore
        torrent.uuid = 'b0b98593-7f1e-4aa3-884e-b230f94cf199';
        // @ts-ignore
        torrentFile.fileName = 'filename';
        // @ts-ignore
        torrentFile.buffer = torrentBuffer;

        jest.spyOn(client, 'putTorrentFile').mockReturnValue(
            new Promise((resolve) => resolve(1234))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile').mockReturnValue(
            new Promise<UnlockFile>((resolve) => resolve({
                link: 'http://example.com/debrided/file.mkv',
                filename: 'debrided-file.mkv',
            },))
        )

        debrider.initialize(torrentQueue)
        torrentQueue.push(new TorrentList([torrent]));
        torrentQueue.pull();
        await debrider.getDebridedFiles(torrent);
        torrentQueue.evacuate(torrent);

        expect(client).toHaveProperty('apiKey', 'token')
        expect(client.removeMagnet).toHaveBeenCalledWith(1234)
    })

    test('initialize with finish torrent when magnet cleaning is disabled', async () => {
        debrider =  new AllDebridDebrider('token', ['mkv', 'avi'], false, client);

        const torrent: Torrent = mock<Torrent>()
        const torrentFile: TorrentFile = mock<TorrentFile>()
        const torrentBuffer: Buffer = mock<Buffer>()

        // @ts-ignore
        torrent.file = torrentFile;
        // @ts-ignore
        torrent.uuid = 'b0b98593-7f1e-4aa3-884e-b230f94cf199';
        // @ts-ignore
        torrentFile.fileName = 'filename';
        // @ts-ignore
        torrentFile.buffer = torrentBuffer;

        jest.spyOn(client, 'putTorrentFile').mockReturnValue(
            new Promise((resolve) => resolve(1234))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile').mockReturnValue(
            new Promise<UnlockFile>((resolve) => resolve({
                link: 'http://example.com/debrided/file.mkv',
                filename: 'debrided-file.mkv',
            },))
        )

        debrider.initialize(torrentQueue)
        torrentQueue.push(new TorrentList([torrent]));
        torrentQueue.pull();
        await debrider.getDebridedFiles(torrent);
        torrentQueue.evacuate(torrent);

        expect(client).toHaveProperty('apiKey', 'token')
        expect(client.removeMagnet).not.toHaveBeenCalled()
    })

    test('getDebridedFiles (torrent file matched)', async () => {
        const torrent: Torrent = mock<Torrent>()
        const torrentFile: TorrentFile = mock<TorrentFile>()
        const torrentBuffer: Buffer = mock<Buffer>()

        // @ts-ignore
        torrent.file = torrentFile;
        // @ts-ignore
        torrentFile.fileName = 'filename';
        // @ts-ignore
        torrentFile.buffer = torrentBuffer;

        jest.spyOn(client, 'putTorrentFile').mockReturnValue(
            new Promise((resolve) => resolve(12))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                },
                {
                    link: 'http://example.com/brided/file.png',
                    filename: 'file.png',
                    size: 14
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile').mockReturnValue(
            new Promise<UnlockFile>((resolve) => resolve({
                link: 'http://example.com/debrided/file.mkv',
                filename: 'debrided-file.mkv',
            },))
        )

        const files: FileList = await debrider.getDebridedFiles(torrent);

        expect(files).toHaveLength(1);
        expect(files.get(0).link).toEqual('http://example.com/debrided/file.mkv')
        expect(files.get(0).filename).toEqual('debrided-file.mkv')
        expect(client.putTorrentFile).toHaveBeenCalledWith(torrentBuffer, 'filename')
        expect(client.getTorrentLinks).toHaveBeenCalledWith(12)
        expect(client.getUnlockFile).toHaveBeenCalledWith('http://example.com/brided/file.mkv')
    })

    test('getDebridedFiles (torrent file without match)', async () => {
        debrider = new AllDebridDebrider('token', null, false, client)

        const torrent: Torrent = mock<Torrent>()
        const torrentFile: TorrentFile = mock<TorrentFile>()
        const torrentBuffer: Buffer = mock<Buffer>()

        // @ts-ignore
        torrent.file = torrentFile;
        // @ts-ignore
        torrentFile.fileName = 'filename';
        // @ts-ignore
        torrentFile.buffer = torrentBuffer;

        jest.spyOn(client, 'putTorrentFile').mockReturnValue(
            new Promise((resolve) => resolve(12))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                },
                {
                    link: 'http://example.com/brided/file.png',
                    filename: 'file.png',
                    size: 14
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile')
            .mockReturnValueOnce(
                new Promise<UnlockFile>((resolve) => resolve({
                    link: 'http://example.com/debrided/file.mkv',
                    filename: 'debrided-file.mkv',
                }))
            )
            .mockReturnValueOnce(
                new Promise<UnlockFile>((resolve) => resolve({
                    link: 'http://example.com/debrided/file.png',
                    filename: 'debrided-file.png',
                }))
            )

        const files: FileList = await debrider.getDebridedFiles(torrent);

        expect(files).toHaveLength(2);
        expect(files.get(0).link).toEqual('http://example.com/debrided/file.mkv')
        expect(files.get(0).filename).toEqual('debrided-file.mkv')
        expect(files.get(1).link).toEqual('http://example.com/debrided/file.png')
        expect(files.get(1).filename).toEqual('debrided-file.png')
        expect(client.putTorrentFile).toHaveBeenCalledWith(torrentBuffer, 'filename')
        expect(client.getTorrentLinks).toHaveBeenCalledWith(12)
        expect(client.getUnlockFile).toHaveBeenCalledWith('http://example.com/brided/file.mkv')
    })

    test('getDebridedFiles (magnet matched)', async () => {
        const torrent: Torrent = mock<Torrent>()

        // @ts-ignore
        torrent.magnet = 'magnet';
        // @ts-ignore
        torrent.file = null;

        jest.spyOn(client, 'putMagnet').mockReturnValue(
            new Promise((resolve) => resolve(12))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                },
                {
                    link: 'http://example.com/brided/file.png',
                    filename: 'file.png',
                    size: 14
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile').mockReturnValue(
            new Promise<UnlockFile>((resolve) => resolve({
                link: 'http://example.com/debrided/file.mkv',
                filename: 'debrided-file.mkv',
            },))
        )

        const files: FileList = await debrider.getDebridedFiles(torrent);

        expect(files).toHaveLength(1);
        expect(files.get(0).link).toEqual('http://example.com/debrided/file.mkv')
        expect(files.get(0).filename).toEqual('debrided-file.mkv')
        expect(client.putMagnet).toHaveBeenCalledWith('magnet')
        expect(client.getTorrentLinks).toHaveBeenCalledWith(12)
        expect(client.getUnlockFile).toHaveBeenCalledWith('http://example.com/brided/file.mkv')
    })

    test('getDebridedFiles (torrent file without match)', async () => {
        debrider = new AllDebridDebrider('token', null, false, client)

        const torrent: Torrent = mock<Torrent>()

        // @ts-ignore
        torrent.magnet = 'magnet';
        // @ts-ignore
        torrent.file = null;

        jest.spyOn(client, 'putMagnet').mockReturnValue(
            new Promise((resolve) => resolve(12))
        )

        jest.spyOn(client, 'getTorrentLinks').mockReturnValue(
            new Promise<MagnetType[] | null>((resolve) => resolve([
                {
                    link: 'http://example.com/brided/file.mkv',
                    filename: 'file.mkv',
                    size: 1324
                },
                {
                    link: 'http://example.com/brided/file.png',
                    filename: 'file.png',
                    size: 14
                }
            ]))
        )

        jest.spyOn(client, 'getUnlockFile')
            .mockReturnValueOnce(
                new Promise<UnlockFile>((resolve) => resolve({
                    link: 'http://example.com/debrided/file.mkv',
                    filename: 'debrided-file.mkv',
                }))
            )
            .mockReturnValueOnce(
                new Promise<UnlockFile>((resolve) => resolve({
                    link: 'http://example.com/debrided/file.png',
                    filename: 'debrided-file.png',
                }))
            )

        const files: FileList = await debrider.getDebridedFiles(torrent);

        expect(files).toHaveLength(2);
        expect(files.get(0).link).toEqual('http://example.com/debrided/file.mkv')
        expect(files.get(0).filename).toEqual('debrided-file.mkv')
        expect(files.get(1).link).toEqual('http://example.com/debrided/file.png')
        expect(files.get(1).filename).toEqual('debrided-file.png')
        expect(client.putMagnet).toHaveBeenCalledWith('magnet')
        expect(client.getTorrentLinks).toHaveBeenCalledWith(12)
        expect(client.getUnlockFile).toHaveBeenCalledWith('http://example.com/brided/file.mkv')
    })

    test('getDebridedFiles (wait for magnet to be ready)', async () => {
        const torrent: Torrent = mock<Torrent>()

        // @ts-ignore
        torrent.magnet = 'magnet';
        // @ts-ignore
        torrent.file = null;

        jest.spyOn(client, 'putMagnet').mockResolvedValue(12)
        jest.spyOn(client, 'getTorrentLinks')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce([{link: 'http://example.com/brided/FILE.MKV', filename: 'FILE.MKV', size: 1324}])
        jest.spyOn(client, 'getUnlockFile').mockResolvedValue({link: 'http://example.com/debrided/FILE.MKV', filename: 'FILE.MKV'})

        const files: FileList = await debrider.getDebridedFiles(torrent);

        expect(files).toHaveLength(1);
        expect(client.getTorrentLinks).toHaveBeenCalledTimes(2)
    })

    test('getDebridedFiles (no file matches the authorized extensions)', async () => {
        const torrent: Torrent = mock<Torrent>()

        // @ts-ignore
        torrent.name = 'torrent';
        // @ts-ignore
        torrent.magnet = 'magnet';
        // @ts-ignore
        torrent.file = null;

        jest.spyOn(client, 'putMagnet').mockResolvedValue(12)
        jest.spyOn(client, 'getTorrentLinks').mockResolvedValue([{link: 'http://example.com/brided/file.mkv.png', filename: 'file.mkv.png', size: 14}])

        await expect(debrider.getDebridedFiles(torrent))
            .rejects.toThrow('No debrided file of "torrent" matches the authorized extensions');
        expect(client.getUnlockFile).not.toHaveBeenCalled()
    })

    test('getDebridedFiles (upload error is propagated and the magnet is cleaned)', async () => {
        const torrent: Torrent = mock<Torrent>()

        // @ts-ignore
        torrent.uuid = 'b0b98593-7f1e-4aa3-884e-b230f94cf199';
        // @ts-ignore
        torrent.magnet = 'magnet';
        // @ts-ignore
        torrent.file = null;

        jest.spyOn(client, 'putMagnet').mockResolvedValue(12)
        jest.spyOn(client, 'getTorrentLinks').mockRejectedValue(new Error('magnet error'))

        debrider.initialize(torrentQueue)

        await expect(debrider.getDebridedFiles(torrent)).rejects.toThrow('magnet error');

        torrentQueue.evacuate(torrent);

        expect(client.removeMagnet).toHaveBeenCalledWith(12)
    })

    test('close', () => {
        debrider.close()
    })
})
