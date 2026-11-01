import {describe, expect, test} from "@jest/globals";
import {createHash} from "crypto";
import {InvalidTorrentError, parseMagnet, parseTorrentFile} from "../../src/torrent/torrent-metadata";

const singleFileInfo = 'd6:lengthi1024e4:name8:file.mkv12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae'
const multiFileInfo = 'd5:filesld6:lengthi10e4:pathl5:a.mkveed6:lengthi20e4:pathl5:b.srteee4:name6:folder12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae'

const sha1 = (value: string) => createHash('sha1').update(Buffer.from(value, 'latin1')).digest('hex')

describe('torrent-metadata', () => {
    test('parseTorrentFile (single file)', () => {
        const torrent = Buffer.from(`d8:announce14:http://tracker4:info${singleFileInfo}e`, 'latin1');

        expect(parseTorrentFile(torrent)).toEqual({hash: sha1(singleFileInfo), name: 'file.mkv', size: 1024});
    })

    test('parseTorrentFile (multiple files)', () => {
        const torrent = Buffer.from(`d4:info${multiFileInfo}8:announce14:http://trackere`, 'latin1');

        expect(parseTorrentFile(torrent)).toEqual({hash: sha1(multiFileInfo), name: 'folder', size: 30});
    })

    test('parseTorrentFile (utf-8 name)', () => {
        const name = Buffer.from('Fête.mkv', 'utf8');
        const info = Buffer.concat([Buffer.from(`d6:lengthi1e4:name${name.length}:`), name, Buffer.from('e')]);
        const torrent = Buffer.concat([Buffer.from('d4:info'), info, Buffer.from('e')]);

        expect(parseTorrentFile(torrent).name).toEqual('Fête.mkv');
    })

    test.each([
        ['empty file', ''],
        ['truncated file', 'd4:infod6:lengthi1'],
        ['missing info', 'd8:announce3:urle'],
        ['not a dictionary', 'li1ee'],
        ['invalid integer', 'd4:infod6:lengthiabcee'],
        ['string longer than the file', 'd4:info99:abce'],
    ])('parseTorrentFile (%s)', (_, content) => {
        expect(() => parseTorrentFile(Buffer.from(content, 'latin1'))).toThrow(InvalidTorrentError);
    })

    test('parseMagnet (hex hash)', () => {
        expect(parseMagnet('magnet:?xt=urn:btih:2F391516F159656F7A055AC53A330643F5A861E3&dn=My+movie&xl=42&tr=http%3A%2F%2Ftracker'))
            .toEqual({hash: '2f391516f159656f7a055ac53a330643f5a861e3', name: 'My movie', size: 42});
    })

    test('parseMagnet (base32 hash)', () => {
        expect(parseMagnet('magnet:?xt=urn:btih:CI5EY3NPOR3MKQVT4WWN5ZYJFTNWZHBH'))
            .toEqual({hash: '123a4c6daf7476c542b3e5acdee7092cdb6c9c27', name: '123a4c6daf7476c542b3e5acdee7092cdb6c9c27', size: 0});
    })

    test.each([
        ['not a magnet', 'http://example.com/file.torrent'],
        ['no info hash', 'magnet:?dn=name'],
        ['invalid info hash', 'magnet:?xt=urn:btih:1234'],
    ])('parseMagnet (%s)', (_, magnet) => {
        expect(() => parseMagnet(magnet)).toThrow(InvalidTorrentError);
    })
})
