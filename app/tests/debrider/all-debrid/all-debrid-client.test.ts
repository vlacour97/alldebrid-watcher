import {beforeEach, describe, expect, jest, test} from "@jest/globals";
import AllDebridClient, {AllDebridError} from "../../../src/debrider/all-debrid/all-debrid-client";
import * as Buffer from "buffer";
import {mock} from "jest-mock-extended";
import axios from "axios";

jest.mock('axios');
describe(AllDebridClient.name, () => {
    let client: AllDebridClient;
    const mockedAxios = axios as jest.Mocked<typeof axios>;

    const success = (data: object) => ({status: 200, data: {status: 'success', data}})
    const failure = (code: string, message: string, status = 200) => ({status, data: {status: 'error', error: {code, message}}})
    const expectPost = (nth: number, url: string, body: object|null = null) => {
        expect(mockedAxios.post).toHaveBeenNthCalledWith(
            nth,
            url,
            null === body ? expect.anything() : new URLSearchParams(body as Record<string, string>),
            expect.objectContaining({
                headers: expect.objectContaining({Authorization: 'Bearer apiKey'})
            })
        )
    }

    beforeEach(() => {
        client = new AllDebridClient(
            'http://allDebridHost.com',
            '/uploadTorrentFileURI',
            '/uploadMagnetURI',
            '/removeMagnetURI',
            '/magnetStatusURI',
            '/magnetFilesURI',
            '/linkUnlockURI',
            '/linkDelayedURI',
            'userAgent',
            0
        )
        client.apiKey = 'apiKey'
        mockedAxios.post.mockReset();
    })

    test('putTorrentFile', async () => {
        const buffer: Buffer = mock<Buffer>();

        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({files: [{id: 123}]}))

        const response = await client.putTorrentFile(buffer, 'filename');

        expect(response).toEqual(123);
        expect(mockedAxios.post).toHaveBeenCalledWith(
            'http://allDebridHost.com/uploadTorrentFileURI?agent=userAgent',
            expect.anything(),
            expect.objectContaining({
                headers: expect.objectContaining({
                    "content-type": expect.stringContaining("multipart/form-data;"),
                    Authorization: 'Bearer apiKey'
                })
            })
        )
    })

    test('putTorrentFile (api error)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(failure('MAGNET_NO_SERVER', 'Server are not allowed to use this feature.'))

        await expect(client.putTorrentFile(mock<Buffer>(), 'filename'))
            .rejects.toThrow('[AllDebrid] MAGNET_NO_SERVER: Server are not allowed to use this feature.');
    })

    test('putTorrentFile (api error with http error status)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(failure('AUTH_BAD_APIKEY', 'The auth apikey is invalid', 401))

        await expect(client.putTorrentFile(mock<Buffer>(), 'filename')).rejects.toBeInstanceOf(AllDebridError);
    })

    test('putTorrentFile (file error)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({files: [{file: 'filename', error: {code: 'MAGNET_INVALID_FILE', message: 'File is not a valid torrent'}}]}))

        await expect(client.putTorrentFile(mock<Buffer>(), 'filename'))
            .rejects.toThrow('[AllDebrid] MAGNET_INVALID_FILE: File is not a valid torrent');
    })

    test('putTorrentFile (invalid response)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue({status: 502, data: '<html>Bad gateway</html>'})

        await expect(client.putTorrentFile(mock<Buffer>(), 'filename'))
            .rejects.toThrow('[AllDebrid] INVALID_RESPONSE: Unexpected response from /uploadTorrentFileURI (HTTP 502)');
    })

    test('putTorrentFile (network error)', async () => {
        mockedAxios.post.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'))

        await expect(client.putTorrentFile(mock<Buffer>(), 'filename'))
            .rejects.toThrow('[AllDebrid] NETWORK_ERROR: Request to /uploadTorrentFileURI failed: getaddrinfo ENOTFOUND');
    })

    test('putMagnet', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({magnets: [{id: 123}]}))

        const response = await client.putMagnet('magnet');

        expect(response).toEqual(123);
        expectPost(1, 'http://allDebridHost.com/uploadMagnetURI?agent=userAgent', {'magnets[]': 'magnet'})
    })

    test('putMagnet (magnet error)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({magnets: [{magnet: 'magnet', error: {code: 'MAGNET_INVALID_URI', message: 'Magnet is not valid'}}]}))

        await expect(client.putMagnet('magnet')).rejects.toThrow('[AllDebrid] MAGNET_INVALID_URI: Magnet is not valid');
    })

    test('getTorrentLinks', async () => {
        mockedAxios.post
            // @ts-ignore
            .mockResolvedValueOnce(success({magnets: {id: 12, status: 'Ready', statusCode: 4}}))
            // @ts-ignore
            .mockResolvedValueOnce(success({
                magnets: [{
                    id: '12',
                    files: [
                        {n: 'filename', s: 12, l: 'http://link.com'},
                        {
                            n: 'folder',
                            e: [
                                {n: 'sub.mkv', s: 34, l: 'http://link.com/sub'},
                                {n: 'deep', e: [{n: 'deep.mkv', s: 56, l: 'http://link.com/deep'}]}
                            ]
                        }
                    ]
                }]
            }))

        const response = await client.getTorrentLinks(12);

        expect(response).toEqual([
            {filename: 'filename', link: 'http://link.com', size: 12},
            {filename: 'sub.mkv', link: 'http://link.com/sub', size: 34},
            {filename: 'deep.mkv', link: 'http://link.com/deep', size: 56},
        ]);
        expectPost(1, 'http://allDebridHost.com/magnetStatusURI?agent=userAgent', {id: '12'})
        expectPost(2, 'http://allDebridHost.com/magnetFilesURI?agent=userAgent', {'id[]': '12'})
    })

    test('getTorrentLinks (status as array)', async () => {
        mockedAxios.post
            // @ts-ignore
            .mockResolvedValueOnce(success({magnets: [{id: 11, status: 'Downloading', statusCode: 1}, {id: 12, status: 'Ready', statusCode: 4}]}))
            // @ts-ignore
            .mockResolvedValueOnce(success({magnets: [{id: 12, files: [{n: 'filename', s: 12, l: 'http://link.com'}]}]}))

        const response = await client.getTorrentLinks(12);

        expect(response).toEqual([{filename: 'filename', link: 'http://link.com', size: 12}]);
    })

    test('getTorrentLinks (not ready)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({magnets: {id: 12, status: 'Uploading', statusCode: 3}}))

        const response = await client.getTorrentLinks(12);

        expect(response).toEqual(null);
        expect(mockedAxios.post).toHaveBeenCalledTimes(1)
    })

    test('getTorrentLinks (magnet in error)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({magnets: {id: 12, status: 'File not available - no peer', statusCode: 15}}))

        await expect(client.getTorrentLinks(12)).rejects.toThrow('[AllDebrid] MAGNET_STATUS_15: File not available - no peer');
    })

    test('getTorrentLinks (files error)', async () => {
        mockedAxios.post
            // @ts-ignore
            .mockResolvedValueOnce(success({magnets: {id: 12, status: 'Ready', statusCode: 4}}))
            // @ts-ignore
            .mockResolvedValueOnce(success({magnets: [{id: '12', error: {code: 'MAGNET_INVALID_ID', message: 'This magnet ID does not exists or is invalid'}}]}))

        await expect(client.getTorrentLinks(12)).rejects.toThrow('[AllDebrid] MAGNET_INVALID_ID');
    })

    test('removeMagnet', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({message: 'Magnet was successfully deleted'}))

        await client.removeMagnet(1234);

        expectPost(1, 'http://allDebridHost.com/removeMagnetURI?agent=userAgent', {id: '1234'})
    })

    test('getUnlockFile', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(success({link: 'http://link.com', filename: 'filename'}))

        const response = await client.getUnlockFile('link');

        expect(response).toEqual({
            link: 'http://link.com',
            filename: 'filename'
        });
        expectPost(1, 'http://allDebridHost.com/linkUnlockURI?agent=userAgent', {link: 'link'})
    })

    test('getUnlockFile (delayed link)', async () => {
        mockedAxios.post
            // @ts-ignore
            .mockResolvedValueOnce(success({filename: 'filename', delayed: 42}))
            // @ts-ignore
            .mockResolvedValueOnce(success({status: 1, time_left: 10}))
            // @ts-ignore
            .mockResolvedValueOnce(success({status: 2, time_left: 0, link: 'http://link.com'}))

        const response = await client.getUnlockFile('link');

        expect(response).toEqual({link: 'http://link.com', filename: 'filename'});
        expectPost(2, 'http://allDebridHost.com/linkDelayedURI?agent=userAgent', {id: '42'})
        expect(mockedAxios.post).toHaveBeenCalledTimes(3)
    })

    test('getUnlockFile (delayed link in error)', async () => {
        mockedAxios.post
            // @ts-ignore
            .mockResolvedValueOnce(success({filename: 'filename', delayed: 42}))
            // @ts-ignore
            .mockResolvedValueOnce(success({status: 3, time_left: 0}))

        await expect(client.getUnlockFile('link')).rejects.toThrow('[AllDebrid] DELAYED_LINK_ERROR');
    })

    test('getUnlockFile (link error)', async () => {
        // @ts-ignore
        mockedAxios.post.mockResolvedValue(failure('LINK_DOWN', 'This link is not available on the file hoster website'))

        await expect(client.getUnlockFile('link')).rejects.toThrow('[AllDebrid] LINK_DOWN');
    })
})
