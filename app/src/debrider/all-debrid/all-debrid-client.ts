import Service from "../../dependency-injection/decorator/service";
import {ServiceParamType} from "../../dependency-injection/param-provider";
import FormData from "form-data";
import axios from "axios";
import * as Buffer from "buffer";

const MAGNET_READY_STATUS_CODE = 4
const MAGNET_FIRST_ERROR_STATUS_CODE = 5

const DELAYED_LINK_PROCESSING_STATUS = 1
const DELAYED_LINK_READY_STATUS = 2

type ApiError = {
    code: string,
    message: string
}

type ApiResponse<T> = {
    status: 'success' | 'error',
    data?: T,
    error?: ApiError
}

type UploadedMagnet = {
    id?: number,
    error?: ApiError
}

type MagnetStatus = {
    id: number,
    status: string,
    statusCode: number
}

type MagnetStatusData = {
    magnets: MagnetStatus | MagnetStatus[]
}

// A node of the files tree: a file has a link "l", a folder has entries "e"
export type FileType = {
    n: string,
    l?: string,
    s?: number,
    e?: FileType[]
}

type MagnetFilesData = {
    magnets: {
        id: number | string,
        files?: FileType[],
        error?: ApiError
    }[]
}

export type MagnetType = {
    link: string,
    filename: string,
    size: number
}

type UnlockData = {
    link?: string,
    filename: string,
    delayed?: number
}

type DelayedData = {
    status: number,
    link?: string
}

export type UnlockFile = {
    link: string,
    filename: string
}

export class AllDebridError extends Error {
    constructor(readonly code: string, message: string) {
        super(`[AllDebrid] ${code}: ${message}`);
        this.name = AllDebridError.name;
    }
}

@Service(
    AllDebridClient.name,
    [
        {
            id: 'https://api.alldebrid.com',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/magnet/upload/file',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/magnet/upload',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/magnet/delete',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4.1/magnet/status',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/magnet/files',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/link/unlock',
            type: ServiceParamType.VALUE
        },
        {
            id: '/v4/link/delayed',
            type: ServiceParamType.VALUE
        },
        {
            id: 'allDebridWatcher',
            type: ServiceParamType.VALUE
        }
    ]
)
export default class AllDebridClient {
    private _apiKey: string

    constructor(
        private readonly allDebridHost: string,
        private readonly uploadTorrentFileURI: string,
        private readonly uploadMagnetURI: string,
        private readonly removeMagnetURI: string,
        private readonly magnetStatusURI: string,
        private readonly magnetFilesURI: string,
        private readonly linkUnlockURI: string,
        private readonly linkDelayedURI: string,
        private readonly userAgent: string,
        private readonly delayedLinkPollingInterval: number = 5000
    ) {

    }

    set apiKey(value: string) {
        this._apiKey = value;
    }

    private getUrl (uri: string) {
        return this.allDebridHost + uri + '?agent=' + encodeURIComponent(this.userAgent)
    }

    private async post<T> (uri: string, body: FormData | URLSearchParams): Promise<T> {
        const headers = {
            ...(body instanceof FormData ? body.getHeaders() : {}),
            Authorization: `Bearer ${this._apiKey}`
        }

        let response
        try {
            // AllDebrid describes errors in the JSON body, even on 4xx/5xx statuses
            response = await axios.post(this.getUrl(uri), body, {headers, validateStatus: () => true})
        } catch (error) {
            throw new AllDebridError('NETWORK_ERROR', `Request to ${uri} failed: ${(error as Error).message}`)
        }

        const payload: ApiResponse<T> | undefined = response.data

        if (payload?.status === 'error') {
            throw new AllDebridError(payload.error?.code ?? 'UNKNOWN_ERROR', payload.error?.message ?? `Request to ${uri} failed`)
        }

        if (payload?.status !== 'success' || undefined === payload.data) {
            throw new AllDebridError('INVALID_RESPONSE', `Unexpected response from ${uri} (HTTP ${response.status})`)
        }

        return payload.data
    }

    private static getUploadedMagnetId(uploaded: UploadedMagnet | undefined): number {
        if (undefined === uploaded) {
            throw new AllDebridError('INVALID_RESPONSE', 'No magnet returned by the upload')
        }

        if (uploaded.error) {
            throw new AllDebridError(uploaded.error.code, uploaded.error.message)
        }

        if (undefined === uploaded.id) {
            throw new AllDebridError('INVALID_RESPONSE', 'No magnet id returned by the upload')
        }

        return uploaded.id
    }

    private static flattenFiles(files: FileType[]): MagnetType[] {
        return files.reduce((flattenFiles: MagnetType[], file: FileType) => {
            if (file.e) {
                return flattenFiles.concat(AllDebridClient.flattenFiles(file.e))
            }

            if (file.l) {
                flattenFiles.push({link: file.l, filename: file.n, size: file.s ?? 0})
            }

            return flattenFiles
        }, [])
    }

    async putTorrentFile(buffer: Buffer, fileName: string): Promise<number> {
        const form = new FormData()
        form.append('files[]', buffer, {
            filepath: fileName,
            contentType: 'application/x-bittorrent'
        })
        const data = await this.post<{files: UploadedMagnet[]}>(this.uploadTorrentFileURI, form);

        return AllDebridClient.getUploadedMagnetId(data.files?.[0]);
    }

    async putMagnet(magnet: string): Promise<number> {
        const data = await this.post<{magnets: UploadedMagnet[]}>(this.uploadMagnetURI, new URLSearchParams({'magnets[]': magnet}));

        return AllDebridClient.getUploadedMagnetId(data.magnets?.[0]);
    }

    async getTorrentLinks (magnetId: number): Promise<MagnetType[]|null> {
        const data = await this.post<MagnetStatusData>(this.magnetStatusURI, new URLSearchParams({id: String(magnetId)}))

        const magnet = Array.isArray(data.magnets)
            ? data.magnets.find(magnet => Number(magnet.id) === Number(magnetId))
            : data.magnets

        if (!magnet) {
            throw new AllDebridError('MAGNET_INVALID_ID', `Magnet ${magnetId} not found`)
        }

        if (magnet.statusCode >= MAGNET_FIRST_ERROR_STATUS_CODE) {
            throw new AllDebridError(`MAGNET_STATUS_${magnet.statusCode}`, magnet.status)
        }

        if (magnet.statusCode !== MAGNET_READY_STATUS_CODE) {
            return null
        }

        const filesData = await this.post<MagnetFilesData>(this.magnetFilesURI, new URLSearchParams({'id[]': String(magnetId)}))
        const magnetFiles = filesData.magnets?.find(magnet => Number(magnet.id) === Number(magnetId))

        if (magnetFiles?.error) {
            throw new AllDebridError(magnetFiles.error.code, magnetFiles.error.message)
        }

        return AllDebridClient.flattenFiles(magnetFiles?.files ?? [])
    }

    async removeMagnet(magnetId: number): Promise<void> {
        await this.post(this.removeMagnetURI, new URLSearchParams({id: String(magnetId)}));
    }

    async getUnlockFile (link: string): Promise<UnlockFile> {
        const data = await this.post<UnlockData>(this.linkUnlockURI, new URLSearchParams({link}))

        if (data.link) {
            return {link: data.link, filename: data.filename}
        }

        if (undefined === data.delayed) {
            throw new AllDebridError('INVALID_RESPONSE', `No download link returned for ${link}`)
        }

        return {link: await this.waitDelayedLink(data.delayed), filename: data.filename}
    }

    private async waitDelayedLink (delayedId: number): Promise<string> {
        for (;;) {
            const data = await this.post<DelayedData>(this.linkDelayedURI, new URLSearchParams({id: String(delayedId)}))

            if (data.status === DELAYED_LINK_READY_STATUS && data.link) {
                return data.link
            }

            if (data.status !== DELAYED_LINK_PROCESSING_STATUS) {
                throw new AllDebridError('DELAYED_LINK_ERROR', `Could not generate the delayed link ${delayedId}`)
            }

            await new Promise(resolve => setTimeout(resolve, this.delayedLinkPollingInterval))
        }
    }
}
