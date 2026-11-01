import {beforeEach, describe, expect, jest, test} from "@jest/globals";
import FilesystemDownloader from "../../src/downloader/filesystem-downloader";
import * as fs from "fs";
import File from "../../src/file/file";
import {mock} from "jest-mock-extended";
import {DownloadEvent} from "../../src/file/download-file";
import {WriteStream} from "fs";
import axios from "axios";
import path from "path";
import {PassThrough} from "stream";
import {pipeline} from "stream/promises";

jest.mock('fs');
jest.mock('axios');
jest.mock('stream/promises');
jest.mock('events');
describe(FilesystemDownloader.name, () => {
    let downloader: FilesystemDownloader;

    beforeEach(() => {
        downloader = new FilesystemDownloader('downloadFolder', 1)
    })

    test('initialize', () => {
        const mockedFs = fs as jest.Mocked<typeof fs>;

        mockedFs.existsSync.mockReturnValue(false);

        downloader.initialize();

        expect(mockedFs.existsSync).toHaveBeenCalledWith('downloadFolder');
        expect(mockedFs.mkdirSync).toHaveBeenCalledWith('downloadFolder');
    })

    test('getDownloadFile', async () => {
        const mockedFs = fs as jest.Mocked<typeof fs>;
        const mockedPipeline = pipeline as jest.MockedFunction<typeof pipeline>;
        const mockedAxios = axios as jest.Mocked<typeof axios>;
        const mockedWriteStream = mock<WriteStream>()
        const mockedError = new Error('download error')
        const stream1 = new PassThrough()
        const stream2 = new PassThrough()

        mockedFs.createWriteStream.mockReturnValue(mockedWriteStream);
        mockedAxios.get
            // @ts-ignore
            .mockResolvedValueOnce({headers: {'content-length': '4'}, data: stream1})
            // @ts-ignore
            .mockResolvedValueOnce({headers: {}, data: stream2})
        mockedPipeline
            .mockImplementationOnce(async () => {
                stream1.emit('data', Buffer.from('ab'))
                await new Promise((resolve) => setTimeout(resolve, 500))
            })
            .mockRejectedValueOnce(mockedError)

        const file1: File = mock<File>();
        const file2: File = mock<File>();

        // @ts-ignore
        file1.filename = 'filename1'
        // @ts-ignore
        file1.link = 'http://example.com/1'
        // @ts-ignore
        file2.filename = '../../etc/filename2'
        // @ts-ignore
        file2.link = 'http://example.com/2'

        const downloadFile1 = downloader.getDownloadFile(file1)
        const downloadFile2 = downloader.getDownloadFile(file2)

        // @ts-ignore
        const mockedEventEmitter1 = downloadFile1.eventEmitter;
        // @ts-ignore
        const mockedEventEmitter2 = downloadFile2.eventEmitter;

        downloadFile1.startDownload();
        await new Promise((resolve) => setTimeout(resolve, 100))
        downloadFile2.startDownload();

        await new Promise((resolve) => setTimeout(resolve, 2000))

        expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'http://example.com/1', {responseType: 'stream'})
        expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'http://example.com/2', {responseType: 'stream'})
        expect(mockedFs.createWriteStream).toHaveBeenNthCalledWith(1, path.join('downloadFolder', 'filename1'))
        expect(mockedFs.createWriteStream).toHaveBeenNthCalledWith(2, path.join('downloadFolder', 'filename2'))

        // @ts-ignore
        expect(mockedEventEmitter1.emit).toHaveBeenNthCalledWith(1, DownloadEvent.START_DOWNLOAD)
        // @ts-ignore
        expect(mockedEventEmitter1.emit).toHaveBeenNthCalledWith(2, DownloadEvent.PROGRESS, 50)
        // @ts-ignore
        expect(mockedEventEmitter1.emit).toHaveBeenNthCalledWith(3, DownloadEvent.DONE)
        // @ts-ignore
        expect(mockedEventEmitter2.emit).toHaveBeenNthCalledWith(1, DownloadEvent.START_DOWNLOAD)
        // @ts-ignore
        expect(mockedEventEmitter2.emit).toHaveBeenNthCalledWith(2, DownloadEvent.ERROR, mockedError)
        // @ts-ignore
        expect(downloader.downloadProcess).toEqual({})
    })

    test('getDownloadFile in a directory', async () => {
        const mockedFs = fs as jest.Mocked<typeof fs>;
        const mockedPipeline = pipeline as jest.MockedFunction<typeof pipeline>;
        const mockedAxios = axios as jest.Mocked<typeof axios>;
        const file: File = mock<File>();

        // @ts-ignore
        file.filename = 'movie.mkv'
        // @ts-ignore
        file.link = 'http://example.com/1'
        mockedFs.createWriteStream.mockReturnValue(mock<WriteStream>());
        // @ts-ignore
        mockedAxios.get.mockResolvedValueOnce({headers: {}, data: new PassThrough()})
        mockedPipeline.mockResolvedValueOnce(undefined)

        const downloadFile = downloader.getDownloadFile(file, path.join('qbittorrent', 'Movie'))
        downloadFile.startDownload();
        await new Promise((resolve) => setTimeout(resolve, 100))

        expect(mockedFs.mkdirSync).toHaveBeenCalledWith(path.join('downloadFolder', 'qbittorrent', 'Movie'), {recursive: true})
        expect(mockedFs.createWriteStream).toHaveBeenLastCalledWith(path.join('downloadFolder', 'qbittorrent', 'Movie', 'movie.mkv'))
    })

    test('getDownloadFile outside of the download folder', () => {
        const file: File = mock<File>();
        // @ts-ignore
        file.filename = 'movie.mkv'

        const downloadFile = downloader.getDownloadFile(file, path.join('..', 'outside'))
        // @ts-ignore
        const mockedEventEmitter = downloadFile.eventEmitter;

        downloadFile.startDownload();

        // @ts-ignore
        expect(mockedEventEmitter.emit).toHaveBeenCalledWith(DownloadEvent.ERROR, expect.objectContaining({
            message: expect.stringContaining('is outside of the download folder')
        }))
    })

    test('close', () => {
        downloader.close();
    })
})
