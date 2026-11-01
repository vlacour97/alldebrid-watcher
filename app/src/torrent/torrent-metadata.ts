import {createHash} from "crypto";

export type TorrentMetadata = {
    hash: string,
    name: string,
    size: number
}

type BencodeValue = number | Buffer | BencodeValue[] | BencodeDictionary
type BencodeDictionary = {[key: string]: BencodeValue}

type DecodedValue = {
    value: BencodeValue,
    end: number
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export class InvalidTorrentError extends Error {
    constructor(message: string) {
        super(message);
        this.name = InvalidTorrentError.name;
    }
}

const readUntil = (buffer: Buffer, start: number, delimiter: string): {text: string, end: number} => {
    const end = buffer.indexOf(delimiter, start, 'latin1');

    if (-1 === end) {
        throw new InvalidTorrentError('Unexpected end of torrent file');
    }

    return {text: buffer.toString('latin1', start, end), end};
}

const readInteger = (text: string): number => {
    if (!/^-?\d+$/.test(text)) {
        throw new InvalidTorrentError(`Invalid integer "${text}" in torrent file`);
    }

    return Number(text);
}

/**
 * Decode the bencoded value starting at "start".
 * "onInfo" receives the byte range of the root "info" dictionary, used to compute the info hash.
 */
const decode = (buffer: Buffer, start: number, onInfo?: (start: number, end: number) => void): DecodedValue => {
    const type = String.fromCharCode(buffer[start]);

    if ('i' === type) {
        const {text, end} = readUntil(buffer, start + 1, 'e');

        return {value: readInteger(text), end: end + 1};
    }

    if ('l' === type) {
        const list: BencodeValue[] = [];
        let position = start + 1;

        while ('e' !== String.fromCharCode(buffer[position])) {
            const decoded = decode(buffer, position);
            list.push(decoded.value);
            position = decoded.end;
        }

        return {value: list, end: position + 1};
    }

    if ('d' === type) {
        const dictionary: BencodeDictionary = {};
        let position = start + 1;

        while ('e' !== String.fromCharCode(buffer[position])) {
            const key = decode(buffer, position);

            if (!Buffer.isBuffer(key.value)) {
                throw new InvalidTorrentError('Invalid dictionary key in torrent file');
            }

            const value = decode(buffer, key.end);
            const keyName = key.value.toString('latin1');

            if ('info' === keyName && undefined !== onInfo) {
                onInfo(key.end, value.end);
            }

            dictionary[keyName] = value.value;
            position = value.end;
        }

        return {value: dictionary, end: position + 1};
    }

    if (/\d/.test(type)) {
        const {text, end} = readUntil(buffer, start, ':');
        const length = readInteger(text);

        if (end + 1 + length > buffer.length) {
            throw new InvalidTorrentError('Unexpected end of torrent file');
        }

        return {value: buffer.subarray(end + 1, end + 1 + length), end: end + 1 + length};
    }

    throw new InvalidTorrentError('Invalid torrent file');
}

const isDictionary = (value: BencodeValue | undefined): value is BencodeDictionary => {
    return undefined !== value && 'number' !== typeof value && !Buffer.isBuffer(value) && !Array.isArray(value);
}

const getFilesSize = (info: BencodeDictionary): number => {
    if ('number' === typeof info.length) {
        return info.length;
    }

    if (!Array.isArray(info.files)) {
        return 0;
    }

    let size = 0;

    for (const file of info.files) {
        if (isDictionary(file) && 'number' === typeof file.length) {
            size += file.length;
        }
    }

    return size;
}

export const parseTorrentFile = (buffer: Buffer): TorrentMetadata => {
    let infoRange: {start: number, end: number}|null = null;

    let root: BencodeValue
    try {
        root = decode(buffer, 0, (start, end) => infoRange = {start, end}).value;
    } catch (error) {
        if (error instanceof InvalidTorrentError) {
            throw error;
        }

        throw new InvalidTorrentError('Invalid torrent file');
    }

    if (!isDictionary(root) || !isDictionary(root.info) || null === infoRange) {
        throw new InvalidTorrentError('No info dictionary found in torrent file');
    }

    const info = root.info;
    const name = info['name.utf-8'] ?? info.name;

    return {
        hash: createHash('sha1').update(buffer.subarray(infoRange.start, infoRange.end)).digest('hex'),
        name: Buffer.isBuffer(name) ? name.toString('utf8') : '',
        size: getFilesSize(info)
    };
}

const base32ToHex = (value: string): string => {
    let bits = '';

    for (const character of value.toUpperCase()) {
        const index = BASE32_ALPHABET.indexOf(character);

        if (-1 === index) {
            throw new InvalidTorrentError(`Invalid base32 info hash "${value}"`);
        }

        bits += index.toString(2).padStart(5, '0');
    }

    return (bits.match(/.{4}/g) ?? []).map(chunk => parseInt(chunk, 2).toString(16)).join('');
}

export const parseMagnet = (magnet: string): TorrentMetadata => {
    if (!magnet.startsWith('magnet:?')) {
        throw new InvalidTorrentError('Invalid magnet link');
    }

    const params = new URLSearchParams(magnet.slice('magnet:?'.length));
    const infoHash = params.getAll('xt')
        .map(xt => xt.match(/^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i)?.[1])
        .find(hash => undefined !== hash);

    if (undefined === infoHash) {
        throw new InvalidTorrentError('No BitTorrent info hash found in magnet link');
    }

    const hash = (40 === infoHash.length ? infoHash : base32ToHex(infoHash)).toLowerCase();

    return {
        hash,
        name: params.get('dn') ?? hash,
        size: Number(params.get('xl')) || 0
    };
}
