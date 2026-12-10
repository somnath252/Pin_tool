import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePinterestInput,
  validateAllowlistedUrl,
  isPrivateOrIpHostname,
} from './urlNormalizer';
import {
  parseLayer1Html,
  parseLayer2PinResource,
  parseLayer2BoardResource,
  parseOembedPin,
  sanitizeFilename,
  formatBytes,
} from './parsers';

test('URL normalizer accepts standard pin, bare ID, localized pin, shortlink, and public board', () => {
  const bare = normalizePinterestInput('1098174690415756357');
  assert.equal(bare.ok, true);
  if (bare.ok) {
    assert.equal(bare.target.kind, 'pin');
    assert.equal(bare.target.pinId, '1098174690415756357');
  }

  const localized = normalizePinterestInput('https://uk.pinterest.com/pin/894231094812/?utm_source=copy');
  assert.equal(localized.ok, true);
  if (localized.ok) {
    assert.equal(localized.target.kind, 'pin');
    assert.equal(localized.target.pinId, '894231094812');
    assert.equal(localized.target.normalizedUrl, 'https://www.pinterest.com/pin/894231094812/');
  }

  const shortlink = normalizePinterestInput('https://pin.it/4k9LmQx');
  assert.equal(shortlink.ok, true);
  if (shortlink.ok) {
    assert.equal(shortlink.target.kind, 'shortlink');
    assert.equal(shortlink.target.shortCode, '4k9LmQx');
  }

  const board = normalizePinterestInput('https://www.pinterest.com/atelier_clay/architectural-light-study/');
  assert.equal(board.ok, true);
  if (board.ok) {
    assert.equal(board.target.kind, 'board');
    assert.equal(board.target.username, 'atelier_clay');
    assert.equal(board.target.boardSlug, 'architectural-light-study');
  }
});

test('SSRF validator strictly blocks non-HTTPS, IP literals, localhost, metadata endpoints, and spoofed hosts', () => {
  const blockedUrls = [
    'http://www.pinterest.com/pin/123456789/',
    'http://127.0.0.1:8080/admin',
    'https://127.0.0.1/pin/123456789/',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/pin/123456789/',
    'https://[::1]/pin/123456789/',
    'https://pinterest.com.evil.org/pin/123456789/',
    'https://user:pass@www.pinterest.com/pin/123456789/',
    'https://www.pinterest.com:8443/pin/123456789/',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ];

  for (const url of blockedUrls) {
    const res = validateAllowlistedUrl(url);
    assert.equal(res.ok, false, `Expected ${url} to be blocked`);
  }

  assert.equal(isPrivateOrIpHostname('192.168.1.1'), true);
  assert.equal(isPrivateOrIpHostname('metadata.local'), true);
  assert.equal(isPrivateOrIpHostname('i.pinimg.com'), false);
});

test('Layer 1 HTML parser extracts video & image renditions from embedded __PWS_DATA__', () => {
  const mockHtml = `
    <html><head></head><body>
    <script id="__PWS_DATA__" type="application/json">
    {
      "props": {
        "initialReduxState": {
          "pins": {
            "1098174690415756357": {
              "id": "1098174690415756357",
              "title": "Modern Glass Architecture Loop",
              "pinner": { "username": "studio_glass" },
              "board": { "name": "Glass Studies" },
              "images": {
                "orig": { "url": "https://i.pinimg.com/originals/ab/cd/ef/glass.jpg", "width": 1080, "height": 1920 },
                "736x": { "url": "https://i.pinimg.com/736x/ab/cd/ef/glass.jpg", "width": 736, "height": 1308 }
              },
              "videos": {
                "video_list": {
                  "V_720P": { "url": "https://v1.pinimg.com/videos/mc/720p/ab/cd/ef/glass_720w.mp4", "width": 720, "height": 1280, "duration": 18000 },
                  "V_HLSV4": { "url": "https://v1.pinimg.com/videos/mc/hls/ab/cd/ef/glass.m3u8", "width": 720, "height": 1280, "duration": 18000 }
                }
              }
            }
          }
        }
      }
    }
    </script></body></html>
  `;

  const parsed = parseLayer1Html(mockHtml, '1098174690415756357');
  assert.ok(parsed);
  assert.equal(parsed.mediaType, 'video');
  assert.equal(parsed.hlsOnly, false);
  assert.equal(parsed.creator, '@studio_glass');
  assert.equal(parsed.items[0].ext, 'mp4');
  assert.equal(parsed.items[0].width, 720);
  assert.equal(parsed.items.length, 3); // 720p mp4 + orig jpg + 736x jpg
});

test('Layer 2 PinResource detects HLS-only videos cleanly', () => {
  const payload = {
    resource_response: {
      data: {
        id: '991122334455',
        title: 'HLS Only Clip',
        videos: {
          video_list: {
            V_HLSV4: {
              url: 'https://v1.pinimg.com/videos/mc/hls/99/11/22/clip.m3u8',
              width: 1080,
              height: 1920,
              duration: 12000,
            },
          },
        },
      },
    },
  };

  const parsed = parseLayer2PinResource(payload, '991122334455');
  assert.ok(parsed);
  assert.equal(parsed.hlsOnly, true);
  assert.equal(parsed.items[0].ext, 'm3u8');
  assert.equal(parsed.items[0].is_hls, true);
});

test('Layer 2 BoardFeedResource caps and maps public board items', () => {
  const payload = {
    resource_response: {
      data: [
        {
          id: '111111111',
          title: 'Pin One',
          board: { name: 'Ceramic Ideas' },
          images: { orig: { url: 'https://i.pinimg.com/originals/11/11/11/one.jpg', width: 1000, height: 1500 } },
        },
        {
          id: '222222222',
          title: 'Pin Two',
          images: { orig: { url: 'https://i.pinimg.com/originals/22/22/22/two.gif', width: 720, height: 960 } },
        },
      ],
    },
  };

  const parsed = parseLayer2BoardResource(payload, 'atelier_clay', 'ceramic-ideas');
  assert.ok(parsed);
  assert.equal(parsed.mediaType, 'board');
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].pin_id, '111111111');
  assert.equal(parsed.items[1].type, 'gif');
});

test('Filename sanitization and byte formatting helpers prevent path/header injection', () => {
  assert.equal(sanitizeFilename('../../etc/passwd\r\nSet-Cookie: x', 'mp4'), 'etcpasswd_Set-Cookie_x.mp4');
  assert.equal(formatBytes(4_820_112), '4.6 MB');
});

test('URL normalizer handles pin.it redirect hops (/url_shortener/ and /pin/<id>/sent/)', () => {
  const shortenerHop = normalizePinterestInput(
    'https://api.pinterest.com/url_shortener/7dDFQc8zg/redirect/'
  );
  assert.equal(shortenerHop.ok, true);
  if (shortenerHop.ok) {
    assert.equal(shortenerHop.target.kind, 'shortlink');
    assert.equal(shortenerHop.target.shortCode, '7dDFQc8zg');
  }

  const sentRedirect = normalizePinterestInput(
    'https://www.pinterest.com/pin/1148488342520394681/sent/?invite_code=abc123&sender=999'
  );
  assert.equal(sentRedirect.ok, true);
  if (sentRedirect.ok) {
    assert.equal(sentRedirect.target.kind, 'pin');
    assert.equal(sentRedirect.target.pinId, '1148488342520394681');
    assert.equal(sentRedirect.target.normalizedUrl, 'https://www.pinterest.com/pin/1148488342520394681/');
  }
});

test('Layer 1 HTML parser extracts 2026 Relay completed-request script and expands 236x seed into full rendition ladder', () => {
  const relayHtml = `
    <html><head></head><body>
    <script data-relay-completed-request="true" type="text/javascript">
      window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("%7B%22pinId%22%3A%221148488342520394681%22%7D", {
        "data": {
          "v3GetPinQuery": {
            "data": {
              "entityId": "1148488342520394681",
              "gridTitle": "Smart ring product landing page concept with pastel clouds &amp; glass health cards",
              "images_236x": {
                "url": "https://i.pinimg.com/236x/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg",
                "width": 236,
                "height": 132
              }
            }
          }
        }
      });
    </script></body></html>
  `;

  const parsed = parseLayer1Html(relayHtml, '1148488342520394681');
  assert.ok(parsed);
  assert.equal(parsed.pinId, '1148488342520394681');
  assert.equal(
    parsed.title,
    'Smart ring product landing page concept with pastel clouds & glass health cards'
  );
  assert.equal(parsed.items.length, 4);
  assert.equal(
    parsed.items[0].direct_url,
    'https://i.pinimg.com/originals/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg'
  );
  assert.equal(
    parsed.thumbnailUrl,
    'https://i.pinimg.com/736x/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg'
  );
  // Preserves landscape 16:9 ratio from 236x132
  assert.ok(parsed.items[0].width > parsed.items[0].height);
});

test('Layer 1 OpenGraph fallback parses content-before-property meta tags and ignores beacon GIFs', () => {
  const ogHtml = `
    <html><head>
      <meta content="https://i.pinimg.com/736x/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg" data-app="true" name="og:image" property="og:image"/>
      <meta content="414" data-app="true" name="og:image:height" property="og:image:height"/>
      <meta content="736" data-app="true" name="og:image:width" property="og:image:width"/>
      <meta content="Lunarix One &amp; Smart Ring UI" data-app="true" name="og:title" property="og:title"/>
    </head><body></body></html>
  `;

  const parsed = parseLayer1Html(ogHtml, '1148488342520394681');
  assert.ok(parsed);
  assert.equal(parsed.title, 'Lunarix One & Smart Ring UI');
  assert.equal(parsed.items.length, 4);
  assert.equal(parsed.items[2].width, 736);
  assert.equal(parsed.items[2].height, 414);

  const beaconHtml = `
    <html><head>
      <meta content="https://i-dualstack-pinterest-map-fastly-net.pinimg.com/_/_/r20.gif" property="og:image"/>
    </head><body></body></html>
  `;
  assert.equal(parseLayer1Html(beaconHtml, '1148488342520394681'), null);
});

test('Layer 2B oEmbed parser extracts creator handle and upgrades 236x thumbnail into multi-resolution items', () => {
  const oembedPayload = {
    title: 'Product concept · Lunarix One',
    author_name: 'HorizonX',
    author_url: 'https://www.pinterest.com/HorizonXApp/',
    thumbnail_url: 'https://i.pinimg.com/236x/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg',
    thumbnail_width: 236,
    thumbnail_height: 132,
  };

  const parsed = parseOembedPin(oembedPayload, '1148488342520394681');
  assert.ok(parsed);
  assert.equal(parsed.creator, '@HorizonXApp');
  assert.equal(parsed.title, 'Product concept · Lunarix One');
  assert.equal(parsed.items.length, 4);
  assert.equal(
    parsed.items[0].direct_url,
    'https://i.pinimg.com/originals/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg'
  );
  assert.equal(
    parsed.thumbnailUrl,
    'https://i.pinimg.com/736x/d7/93/98/d7939890dbc81bf514a931c40645ba7b.jpg'
  );
});
