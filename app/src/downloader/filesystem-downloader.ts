import DownloaderInterface, {DownloaderType} from "./downloader-interface";
import {DownloadEvent, DownloadFile} from "../file/download-file";
import File from "../file/file";
import EventEmitter from "events";
import Downloader from "./decorator/downloader";
import {ServiceParamType} from "../dependency-injection/param-provider";
import * as fs from "fs";
import path from "path";
import {pipeline} from "stream/promises";
import axios from "axios";
import { v4 as uuidv4 } from 'uuid';

const PROGRESS_THROTTLE_DURATION = 1000

@Downloader(
    DownloaderType.FILESYSTEM,
    [
        {
            id: 'DOWNLOAD_FOLDER',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: '/downloads'
        },
        {
            id: 'MAX_PARALLELS_DOWNLOADS',
            type: ServiceParamType.ENVIRONMENT_VARIABLE,
            default: 5
        }
    ]
)
export default class FilesystemDownloader implements DownloaderInterface {
    private readonly downloadFolder: string
    private readonly maxParallelsDownloads: number
    private readonly downloadProcess: {[key: string]: string}

    constructor(downloadFolder: string, maxParallelsDownloads: number) {
        this.downloadFolder = downloadFolder;
        this.maxParallelsDownloads = maxParallelsDownloads;
        this.downloadProcess = {};
    }

    initialize(): void {
        if (!fs.existsSync(this.downloadFolder)){
            fs.mkdirSync(this.downloadFolder);
        }
    }

    getDownloadFile(file: File, directory: string|null = null): DownloadFile {
        const eventEmitter = new EventEmitter();
        return new DownloadFile(file, () => {
            this.onDownload(eventEmitter, file, directory);
        }, eventEmitter);
    }

    private getDestination(file: File, directory: string|null): string {
        const folder = path.join(this.downloadFolder, directory ?? '');
        const relativeFolder = path.relative(this.downloadFolder, folder);

        // Never write outside of the download folder
        if (relativeFolder.startsWith('..') || path.isAbsolute(relativeFolder)) {
            throw new Error(`The download directory "${directory}" is outside of the download folder`);
        }

        return path.join(folder, path.basename(file.filename));
    }

    private onDownload(eventEmitter: EventEmitter, file: File, directory: string|null) {
        if (Object.keys(this.downloadProcess).length >= this.maxParallelsDownloads) {
            setTimeout(() => {
                this.onDownload(eventEmitter, file, directory)
            }, 1000);
            return;
        }

        let destination: string
        try {
            destination = this.getDestination(file, directory);
        } catch (error) {
            eventEmitter.emit(DownloadEvent.ERROR, error);
            return;
        }

        const processId = uuidv4();

        this.downloadProcess[processId] = destination;
        eventEmitter.emit(DownloadEvent.START_DOWNLOAD);

        this.download(eventEmitter, file.link, destination)
            .then(() => eventEmitter.emit(DownloadEvent.DONE))
            .catch((error: Error) => eventEmitter.emit(DownloadEvent.ERROR, error))
            .finally(() => delete this.downloadProcess[processId])
    }

    private async download(eventEmitter: EventEmitter, link: string, destination: string): Promise<void> {
        fs.mkdirSync(path.dirname(destination), {recursive: true});

        const response = await axios.get(link, {responseType: 'stream'});
        const totalSize = Number(response.headers['content-length']) || 0;
        let downloadedSize = 0;
        let lastProgressAt = 0;

        response.data.on('data', (chunk: Buffer) => {
            downloadedSize += chunk.length;

            if (totalSize > 0 && Date.now() - lastProgressAt >= PROGRESS_THROTTLE_DURATION) {
                lastProgressAt = Date.now();
                eventEmitter.emit(DownloadEvent.PROGRESS, Math.round(downloadedSize / totalSize * 10000) / 100);
            }
        });

        await pipeline(response.data, fs.createWriteStream(destination));
    }

    close(): void {
    }
}
