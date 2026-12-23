/** Chzzk VS - 중계글 작성 전용 서비스 워커 */
importScripts('live-stream-fetch.js');
importScripts('screenshot-upload.js');
const DEFAULT_DESTINATION = {
  id: 'virtual_streamer',
  name: '버츄얼 스트리머 미니 갤러리',
  url: 'https://gall.dcinside.com/mini/board/lists/?id=virtual_streamer'
};

let offscreenCreating = null;
let dcconContextTabPromise = null;
let dcconContextTab = null;
async function ensureDcconContextTab(forceNew = false, targetUrl = 'https://gall.dcinside.com/mini/board/write/?id=virtual_streamer') {
  if (!forceNew && dcconContextTab?.id) {
    try {
      const current = await chrome.tabs.get(dcconContextTab.id);
      if (new URL(current.url || '').hostname === 'gall.dcinside.com') {
        const probe = await chrome.scripting.executeScript({ target: { tabId: current.id, frameIds: [0] }, world: 'MAIN', func: () => /(?:^|;\s*)ci_c=/.test(document.cookie) });
        if (probe?.[0]?.result) return dcconContextTab.id;
      }
      dcconContextTab = null; dcconContextTabPromise = null;
    } catch (_) { dcconContextTab = null; dcconContextTabPromise = null; }
  }
  if (!dcconContextTabPromise) {
    dcconContextTabPromise = (async () => {
      if (!forceNew) {
        const existing = await chrome.tabs.query({ url: ['https://gall.dcinside.com/*'] });
        const loginChecks = await Promise.all(existing.map(async tab => {
          try {
            const probe = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, world: 'MAIN', func: () => ({ ready: document.readyState === 'complete', hasCiCookie: /(?:^|;\s*)ci_c=/.test(document.cookie) }) });
            return { tab, loggedIn: Boolean(probe?.[0]?.result?.hasCiCookie) };
          } catch (_) { return { tab, loggedIn: false }; }
        }));
        loginChecks.sort((a, b) => Number(b.loggedIn) - Number(a.loggedIn) || Number(/\/board\/write\//.test(b.tab.url || '')) - Number(/\/board\/write\//.test(a.tab.url || '')) || Number(b.tab.lastAccessed || 0) - Number(a.tab.lastAccessed || 0));
        if (loginChecks.length && loginChecks[0].loggedIn) {
          dcconContextTab = { id: loginChecks[0].tab.id, owned: false };
          return loginChecks[0].tab.id;
        }
      }
      const tab = await chrome.tabs.create({ url: targetUrl, active: false });
      dcconContextTab = { id: tab.id, owned: true };
      await new Promise((resolve, reject) => {
        const finish = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); resolve(); };
        const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error('디시 페이지 준비 시간 초과')); }, 20000);
        const listener = (id, info) => { if (id === tab.id && info.status === 'complete') finish(); };
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tab.id).then(current => { if (current.status === 'complete') finish(); }).catch(reject);
      });
      return tab.id;
    })().catch(error => { dcconContextTabPromise = null; dcconContextTab = null; throw error; });
  }
  return await dcconContextTabPromise;
}
async function requestDcconPage(pageNumber, galleryUrl) {
  let referrer = 'https://gall.dcinside.com/mini/board/write/?id=virtual_streamer';
  try {
    const gallery = new URL(galleryUrl || '');
    if (gallery.hostname === 'gall.dcinside.com') referrer = gallery.href.replace(/\/board\/lists\/?(?=\?|$)/, '/board/write/').replace(/\/$/, '/write/');
  } catch (_) {}
  let candidates = await chrome.tabs.query({ url: ['https://gall.dcinside.com/*'] });
  candidates.sort((a, b) => Number(/\/board\/write\//.test(b.url || '')) - Number(/\/board\/write\//.test(a.url || '')) || Number(b.lastAccessed || 0) - Number(a.lastAccessed || 0));
  if (!candidates.length) candidates = [{ id: await ensureDcconContextTab(false, referrer), url: referrer }];
  const candidateCount = candidates.length;
  let lastResult = null;
  for (const candidate of candidates) {
    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: candidate.id, frameIds: [0] }, world: 'MAIN', args: [pageNumber, referrer],
        func: async (page, requestReferrer) => {
          let ciToken = '';
          try { ciToken = decodeURIComponent(document.cookie.match(/(?:^|;\s*)ci_c=([^;]*)/)?.[1] || ''); } catch (_) {}
          const forms = [
            ...(ciToken ? [{ ci_t: ciToken, target: 'icon', page: String(page) }] : []),
            { target: 'icon', page: String(page) },
            { target: 'icon', page: String(page), list_opt: 'use' }
          ];
          let last = { status: 0, data: null, hint: '', contentType: '', hasCiToken: Boolean(ciToken) };
          for (const fields of forms) {
            const response = await fetch('https://gall.dcinside.com/dccon/lists', {
              method: 'POST', credentials: 'include', cache: 'no-store', referrer: requestReferrer,
              headers: { Accept: 'application/json, text/javascript, */*; q=0.01', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
              body: new URLSearchParams(fields)
            });
            const text = await response.text();
            let data = null;
            try { data = JSON.parse(text); } catch (_) {}
            let hint = '';
            try { hint = String(new DOMParser().parseFromString(text, 'text/html').body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100); } catch (_) {}
            last = { status: response.status, data, hint, contentType: response.headers.get('content-type') || '', hasCiToken: Boolean(ciToken) };
            if (response.ok && data?.target === 'icon' && Array.isArray(data.list)) return last;
          }
          return last;
        }
      });
    } catch (_) { continue; }
    const result = results?.[0]?.result;
    if (result?.status >= 200 && result?.status < 300 && result?.data?.target === 'icon' && Array.isArray(result?.data?.list)) {
      dcconContextTab = { id: candidate.id, owned: dcconContextTab?.id === candidate.id && dcconContextTab.owned === true };
      return result.data;
    }
    lastResult = result || lastResult;
  }
  const responseHint = lastResult?.status ? ` HTTP ${lastResult.status}${lastResult.contentType ? ', ' + lastResult.contentType : ''}.` : '';
  const listHint = lastResult?.data?.list === false ? ' 응답 list=false입니다. 열린 디시 탭 중 로그인된 글쓰기 탭이 있는지 확인해 주세요.' : '';
  const tokenHint = lastResult ? (lastResult.hasCiToken ? ' ci_t 쿠키값은 요청에 포함됐습니다.' : ' ci_t에 사용할 ci_c 쿠키를 읽지 못했습니다.') : '';
  throw new Error('디시콘 목록 응답을 읽지 못했습니다.' + responseHint + listHint + tokenHint + ` 시도한 디시 탭: ${candidateCount}개.` + (lastResult?.hint ? ' (' + lastResult.hint + ')' : ''));
}
function normalizeDcconImageUrl(value) {
  if (!value) return '';
  try { return new URL(String(value), 'https://gall.dcinside.com').href; } catch (_) { return ''; }
}
function dcconScalar(value) { return Array.isArray(value) ? value[0] : value; }
function extractDcconPackages(response) {
  if (Array.isArray(response?.list)) return response.list;
  if (!Array.isArray(response?.folders)) return [];
  const grouped = new Map();
  const imageKeys = ['list_img', 'img_src', 'src', 'img', 'image', 'image_url', 'img_url', 'icon_img', 'icon_url', 'url'];
  const collectItems = (node, packageIdx, out, depth = 0) => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) { node.forEach(child => collectItems(child, packageIdx, out, depth + 1)); return; }
    if (typeof node !== 'object') return;
    const ownPackage = String(dcconScalar(node.package_idx || node.packageIdx) || packageIdx || '');
    const detailValues = node.detail_idx || node.detailIdx || node.detail_id || node.detailId;
    const imageValue = imageKeys.map(key => node[key]).find(value => typeof dcconScalar(value) === 'string' && /^https?:\/\//i.test(dcconScalar(value)));
    if (detailValues) {
      const detailIds = Array.isArray(detailValues) ? detailValues : [detailValues];
      const imageValues = Array.isArray(imageValue) ? imageValue : (imageValue ? [imageValue] : []);
      detailIds.forEach((detailId, index) => {
        const image = dcconScalar(imageValues[index] ?? imageValues[0]) || '';
        out.push({ ...node, package_idx: ownPackage, detail_idx: dcconScalar(detailId), list_img: image });
      });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'package_idx' || key === 'packageIdx') continue;
      if (value && typeof value === 'object') collectItems(value, ownPackage, out, depth + 1);
    }
  };
  for (const folder of response.folders) {
    const folderName = folder?.name || '디시콘';
    for (const icon of Array.isArray(folder?.icons) ? folder.icons : []) {
      const packageIdx = String(dcconScalar(icon?.package_idx || icon?.packageIdx) || '');
      if (!packageIdx) continue;
      const current = grouped.get(packageIdx) || {
        package_idx: packageIdx,
        title: icon.package_title || icon.packageTitle || icon.pack_title || folderName,
        creator: icon.creator || icon.author || icon.maker || '',
        main_img_url: icon.package_img || icon.package_img_url || icon.cover_img || icon.cover_url || icon.main_img_url || icon.main_img || '',
        detail: []
      };
      collectItems(icon, packageIdx, current.detail);
      grouped.set(packageIdx, current);
    }
  }
  return [...grouped.values()].map(pack => ({
    ...pack,
    detail: [...new Map(pack.detail.filter(item => item.detail_idx && item.list_img).map(item => [`${item.detail_idx}|${item.list_img}`, item])).values()]
  }));
}
async function syncDcconLibrary(galleryUrl) {
  const first = await requestDcconPage(0, galleryUrl);
  const rawPackages = [...extractDcconPackages(first)];
  const maxPageIndex = Math.max(0, Math.min(50, Number(first.max_page) || 0));
  for (let page = 1; page <= maxPageIndex; page++) {
    try {
      rawPackages.push(...extractDcconPackages(await requestDcconPage(page, galleryUrl)));
    } catch (error) {
      if (page > 0 && /응답 list=false/.test(error?.message || '')) break;
      throw error;
    }
  }
  const mergedPackages = new Map();
  for (const pack of rawPackages) {
    const packageId = String(dcconScalar(pack?.package_idx) || '');
    if (!packageId) continue;
    const previous = mergedPackages.get(packageId);
    const details = new Map();
    for (const item of [...(previous?.detail || []), ...(Array.isArray(pack.detail) ? pack.detail : [])]) {
      const detailId = String(dcconScalar(item?.detail_idx || item?.detailIdx || item?.id) || '');
      const detailUrl = normalizeDcconImageUrl(dcconScalar(item?.list_img || item?.img_src || item?.src));
      const key = detailId || detailUrl;
      if (key) details.set(key, item);
    }
    mergedPackages.set(packageId, { ...previous, ...pack, package_idx: packageId, detail: [...details.values()] });
  }
  rawPackages.length = 0;
  rawPackages.push(...mergedPackages.values());
  const stored = await chrome.storage.local.get({ dcconFavorites: [], dcconFolders: ['기본'], dcconPackageSettings: {} });
  const oldItems = Array.isArray(stored.dcconFavorites) ? stored.dcconFavorites : [];
  const oldByUrl = new Map(oldItems.map(item => [item.url, item]));
  const packages = rawPackages.map(pack => {
    const package_idx = String(dcconScalar(pack.package_idx) || '');
    const coverUrl = normalizeDcconImageUrl(pack.main_img_url || pack.main_img || pack.img_src || pack.cover_img || pack.cover_url || pack.package_img || pack.package_img_url || pack.list_img || pack.img);
    const items = (Array.isArray(pack.detail) ? pack.detail : []).map(item => {
      const detailIdx = dcconScalar(item.detail_idx || item.detailIdx || item.id);
      const url = normalizeDcconImageUrl(dcconScalar(item.list_img || item.img_src || item.src));
      const old = oldByUrl.get(url);
      const imageHost = (() => { try { return new URL(url).hostname; } catch (_) { return ''; } })();
      if (!url || !/^dcimg\d*\.dcinside\.com$/i.test(imageHost) || !detailIdx) return null;
      return {
        id: old?.id || `dccon_${package_idx}_${detailIdx}`, detail: String(detailIdx),
        package_idx: String(dcconScalar(item.package_idx) || package_idx), packageTitle: item.package_title || pack.title || pack.package_title || '디시콘',
        creator: item.creator || pack.creator || pack.author || pack.maker || '',
        packageCoverUrl: coverUrl || normalizeDcconImageUrl(item.package_img || item.package_img_url || item.img_src),
        name: item.title || pack.title || '디시콘', url,
        previewBackupUrl: normalizeDcconImageUrl(item.video_src), folder: '디시콘', favorite: Boolean(old?.favorite)
      };
    }).filter(Boolean);
    return { package_idx, name: items[0]?.packageTitle || pack.title || pack.package_title || '디시콘', creator: pack.creator || pack.author || pack.maker || '', coverUrl: coverUrl || items[0]?.packageCoverUrl || items[0]?.url || '', items };
  }).filter(pack => pack.package_idx && pack.items.length);
  if (!packages.length) throw new Error('디시콘 목록 응답에 사용할 수 있는 항목이 없습니다. 기존 보관함은 유지했습니다.');
  if (!packages.length && Array.isArray(first.folders)) {
    const iconCount = first.folders.reduce((sum, folder) => sum + (Array.isArray(folder?.icons) ? folder.icons.length : 0), 0);
    if (iconCount) {
      const sampleKeys = Object.keys(first.folders.find(folder => Array.isArray(folder?.icons) && folder.icons.length)?.icons?.[0] || {}).join(', ');
      throw new Error(`디시 응답에 폴더 ${first.folders.length}개, 아이콘 ${iconCount}개가 있지만 상세 이미지와 연결하지 못했습니다. 응답 항목: ${sampleKeys || '키 없음'}`);
    }
  }
  const scannedItems = packages.flatMap(pack => pack.items);
  const scannedUrls = new Set(scannedItems.map(item => item.url));
  const dcconFavorites = [...scannedItems, ...oldItems.filter(item => !item.package_idx && !scannedUrls.has(item.url))];
  const dcconPackageSettings = stored.dcconPackageSettings && typeof stored.dcconPackageSettings === 'object' ? stored.dcconPackageSettings : {};
  packages.forEach((pack, index) => {
    const current = dcconPackageSettings[pack.package_idx] || {};
    dcconPackageSettings[pack.package_idx] = { ...current, enabled: current.enabled !== false, order: Number.isFinite(Number(current.order)) ? Number(current.order) : index, title: pack.name, creator: pack.creator, cover: pack.coverUrl };
  });
  const dcconFolders = Array.isArray(stored.dcconFolders) ? stored.dcconFolders : ['기본'];
  if (packages.length && !dcconFolders.includes('디시콘')) dcconFolders.push('디시콘');
  await chrome.storage.local.set({ dcconFavorites, dcconFolders, dcconPackageSettings, dcconLivePackages: packages });
  return { packages, dcconFavorites, dcconFolders, dcconPackageSettings };
}
async function ensureWebpOffscreen() {
  if (!chrome.offscreen) return false;
  if (await chrome.offscreen.hasDocument()) return true;
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['WORKERS'], justification: 'WebP 압축을 탭과 독립된 백그라운드에서 계속 처리합니다.'
    }).finally(() => { offscreenCreating = null; });
  }
  await offscreenCreating; return true;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'RELEASE_DCCON_CONTEXT') {
    const owned = dcconContextTab?.owned;
    const tabId = dcconContextTab?.id;
    dcconContextTab = null;
    dcconContextTabPromise = null;
    if (owned && Number.isInteger(tabId)) chrome.tabs.remove(tabId).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }
  if (message?.type === 'FETCH_DCCON_PREVIEW') {
    let pageUrl;
    let imageUrl;
    try { pageUrl = new URL(sender.tab?.url || ''); imageUrl = new URL(message.url || ''); } catch (_) {}
    if (!pageUrl || !(pageUrl.hostname === 'chzzk.naver.com' || pageUrl.hostname === 'youtube.com' || pageUrl.hostname.endsWith('.youtube.com')) || !imageUrl || !/^dcimg\d*\.dcinside\.com$/i.test(imageUrl.hostname)) {
      sendResponse({ ok: false, error: '디시콘 미리보기 주소를 확인할 수 없습니다.' });
      return false;
    }
    const toDataUrl = async response => {
      if (!response.ok) throw new Error('미리보기 이미지 요청 실패 (' + response.status + ')');
      const receivedType = response.headers.get('content-type') || '';
      if (receivedType && !/^image\//i.test(receivedType) && !/octet-stream/i.test(receivedType)) throw new Error('미리보기 응답이 이미지가 아닙니다.');
      const contentType = /^image\//i.test(receivedType) ? receivedType : 'image/gif';
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length) throw new Error('미리보기 이미지가 비어 있습니다.');
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      return 'data:' + contentType + ';base64,' + btoa(binary);
    };
    const fetchFromDcconPage = async () => {
      if (!dcconContextTabPromise) {
        dcconContextTabPromise = (async () => {
          const existing = await chrome.tabs.query({ url: ['https://gall.dcinside.com/*'] });
          if (existing.length) { dcconContextTab = { id: existing[0].id, owned: false }; return dcconContextTab.id; }
          const tab = await chrome.tabs.create({ url: 'https://gall.dcinside.com/', active: false });
          dcconContextTab = { id: tab.id, owned: true };
          await new Promise((resolve, reject) => {
            const finish = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); resolve(); };
            const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error('디시 페이지 준비 시간 초과')); }, 20000);
            const listener = (id, info) => { if (id === tab.id && info.status === 'complete') finish(); };
            chrome.tabs.onUpdated.addListener(listener);
            chrome.tabs.get(tab.id).then(current => { if (current.status === 'complete') finish(); }).catch(reject);
          });
          return tab.id;
        })().catch(error => { dcconContextTabPromise = null; throw error; });
      }
      const tabId = await dcconContextTabPromise;
      const results = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        world: 'MAIN',
        args: [imageUrl.href],
        func: async url => {
          const response = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
          if (!response.ok) throw new Error('디시 페이지 이미지 요청 실패 (' + response.status + ')');
          const blob = await response.blob();
          if (!blob.size) throw new Error('미리보기 이미지가 비어 있습니다.');
          return await new Promise((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('미리보기 변환 실패')); reader.readAsDataURL(blob);
          });
        }
      });
      const dataUrl = results[0]?.result;
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) throw new Error('디시 페이지에서 미리보기 이미지를 읽지 못했습니다.');
      return dataUrl;
    };
    fetch(imageUrl.href, { credentials: 'omit', cache: 'force-cache' }).then(toDataUrl)
      .catch(() => fetchFromDcconPage())
      .then(dataUrl => sendResponse({ ok: true, dataUrl }))
      .catch(error => sendResponse({ ok: false, error: error.message || '미리보기 이미지를 불러오지 못했습니다.' }));
    return true;
  }
  if (message?.type !== 'SYNC_DCCON_LIBRARY') return false;
  (async () => {
    let sourceUrl = sender.tab?.url || '';
    if (!sourceUrl && sender.url?.startsWith(chrome.runtime.getURL(''))) {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      sourceUrl = activeTab?.url || '';
    }
    let url;
    try { url = new URL(sourceUrl); } catch (_) {}
    if (!url || !(url.hostname === 'chzzk.naver.com' || url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com'))) {
      sendResponse({ ok: false, error: '치지직 또는 유튜브 탭에서 디시콘 보관함 동기화를 실행해 주세요.' });
      return;
    }
    const data = await syncDcconLibrary(message.galleryUrl || '');
    sendResponse({ ok: true, data });
  })().catch(error => sendResponse({ ok: false, error: error.message || '디시콘 목록을 불러오지 못했습니다.' }));
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'ENSURE_WEBP_OFFSCREEN') return false;
  ensureWebpOffscreen().then(ok => sendResponse({ ok })).catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

function collectMediaUrls(value, results = [], keyHint = '') {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) results.push({ url: value.replace(/&amp;/g, '&'), key: keyHint });
    return results;
  }
  if (!value || typeof value !== 'object') return results;
  for (const [key, child] of Object.entries(value)) collectMediaUrls(child, results, key);
  return results;
}

function chooseClipVideoUrl(payload) {
  const adaptations = payload?.card?.content?.vod?.playback?.MPD?.flatMap(item => item?.Period || [])
    ?.flatMap(item => item?.AdaptationSet || []) || [];
  const progressive = adaptations.find(item => String(item?.['@mimeType'] || item?.mimeType || '').toLowerCase() === 'video/mp4');
  const representations = progressive?.Representation || [];
  const directBaseUrl = representations.flatMap(item => item?.BaseURL || []).find(url => typeof url === 'string' && /^https?:\/\//i.test(url));
  if (directBaseUrl) return directBaseUrl.replace(/&amp;/g, '&');
  const imagePattern = /\.(?:jpe?g|png|gif|webp)(?:\?|$)|thumbnail|image/i;
  const candidates = collectMediaUrls(payload)
    .filter(item => !imagePattern.test(item.url) && !imagePattern.test(item.key))
    .map(item => ({
      ...item,
      score: (/\.mp4(?:\?|$)/i.test(item.url) ? 100 : 0)
        + (/source|video|baseurl|playback/i.test(item.key) ? 30 : 0)
        + (/vod|video|stream/i.test(item.url) ? 10 : 0)
    }))
    .filter(item => item.score >= 30)
    .sort((a, b) => b.score - a.score);
  return candidates[0]?.url || '';
}

async function fetchJson(url) {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (payload?.code && payload.code !== 200) throw new Error(payload.message || `API ${payload.code}`);
  return payload;
}

async function resolveChzzkClipMedia(clipId, pageUrl) {
  let info;
  try { info = await fetchJson(`https://api.chzzk.naver.com/service/v1/play-info/clip/${encodeURIComponent(clipId)}`); }
  catch (_) { info = await fetchJson(`https://api.chzzk.naver.com/service/v1/clips/${encodeURIComponent(clipId)}/detail`); }
  let content = info?.content || info;
  let mediaUrl = chooseClipVideoUrl(content);
  if (mediaUrl) return { url: mediaUrl, source: 'play-info' };

  if (!(content?.videoId || content?.video?.videoId || content?.content?.videoId)) {
    const detail = await fetchJson(`https://api.chzzk.naver.com/service/v1/clips/${encodeURIComponent(clipId)}/detail`);
    content = detail?.content || detail;
  }
  const videoId = content?.videoId || content?.video?.videoId || content?.content?.videoId;
  if (!videoId) throw new Error('클립 재생 정보에 videoId가 없습니다.');
  const params = new URLSearchParams({
    seedMediaId: String(videoId), seedType: 'SPECIFIC', serviceType: 'CHZZK',
    mediaType: 'VOD', panelType: 'sdk_chzzk', recType: 'CHZZK', referer: pageUrl || '',
    recId: content?.recId || JSON.stringify({ seedClipUID: clipId, fromType: 'GLOBAL', listType: 'RECOMMEND' }),
    enableReverse: 'false', adAllowed: 'Y', clickNsc: 'chzzk_url_clip', clickArea: 'clip_item', deviceType: 'html5_mo'
  });
  let lastError;
  for (const version of ['v9', 'v5']) {
    try {
      const hub = await fetchJson(`https://api-videohub.naver.com/shortformhub/feeds/${version}/card?${params}`);
      mediaUrl = chooseClipVideoUrl(hub);
      if (mediaUrl) return { url: mediaUrl, source: `videohub-${version}` };
    } catch (error) { lastError = error; }
  }
  throw new Error(lastError?.message || '클립 원본 MP4 주소를 찾지 못했습니다.');
}

chrome.runtime.onInstalled.addListener(async () => {
  const saved = await chrome.storage.sync.get(['galleryDestinations', 'selectedGalleryUrl', 'showQuickWidget', 'showYoutubeQuickWidget']);
  const destinations = Array.isArray(saved.galleryDestinations) && saved.galleryDestinations.length
    ? saved.galleryDestinations : [DEFAULT_DESTINATION];
  await chrome.storage.sync.set({
    galleryDestinations: destinations,
    selectedGalleryUrl: saved.selectedGalleryUrl || destinations[0].url,
    showQuickWidget: saved.showQuickWidget !== false,
    showYoutubeQuickWidget: saved.showYoutubeQuickWidget !== false
  });
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || !tab.url?.startsWith('https://chzzk.naver.com/')) {
    const [chzzkTab] = await chrome.tabs.query({ url: 'https://chzzk.naver.com/*' });
    if (chzzkTab?.id) {
      await chrome.tabs.update(chzzkTab.id, { active: true });
      chrome.tabs.sendMessage(chzzkTab.id, { type: 'OPEN_GALLERY_DRAFT' });
      return;
    }
    const created = await chrome.tabs.create({ url: 'https://chzzk.naver.com/' });
    const listener = (tabId, info) => {
      if (tabId !== created.id || info.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.sendMessage(tabId, { type: 'OPEN_GALLERY_DRAFT' });
    };
    chrome.tabs.onUpdated.addListener(listener);
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'OPEN_GALLERY_DRAFT' });
});

async function removePostedShelfItems(context) {
  const ids=new Set(context?.mediaShelfIds || []);if(!context?.submitArmed || !ids.size)return;
  const stored=await chrome.storage.local.get('liveShotMediaIndex');
  await chrome.storage.local.set({liveShotMediaIndex:(stored.liveShotMediaIndex || []).filter(item=>!ids.has(item.id))});
  await chrome.storage.local.remove([...ids].map(id=>'liveShotMedia:'+id));
}
const finishingPosts=new Set();
function isPostedView(url) {
  try { const parsed=new URL(url);return /(^|\.)dcinside\.com$/.test(parsed.hostname) && /\/(?:view|view\.php)(?:\/|$)/.test(parsed.pathname); } catch (_) { return false; }
}
async function finishPostedWindow(tabId, url) {
  if(!tabId || finishingPosts.has(tabId))return;
  let isPostList=false;
  try {const parsed=new URL(url);isPostList=/(^|\.)dcinside\.com$/.test(parsed.hostname)&&/\/(?:lists?|lists?\.php)(?:\/|$)/.test(parsed.pathname);}catch(_){return;}
  if(!isPostedView(url)&&!isPostList)return;
  finishingPosts.add(tabId);
  try {
    const key=`post_source_${tabId}`,stored=await chrome.storage.session.get(key),context=stored[key];
    if(!context?.submitArmed)return;
    // Storage cleanup or a disconnected source tab must not prevent closing.
    try { await removePostedShelfItems(context); } catch(error) { console.warn('[LiveShot] 임시저장 정리 실패',error); }
    if(context.sourceTabId){
      try { await chrome.tabs.sendMessage(context.sourceTabId,{type:'POST_STATUS',success:true}); } catch (_) {}
      try { const source=await chrome.tabs.get(context.sourceTabId);await chrome.tabs.update(source.id,{active:true});await chrome.windows.update(source.windowId,{focused:true}); } catch (_) {}
    }
    const target=await chrome.tabs.get(tabId).catch(()=>null);
    if(context.isPopup && target){
      const win=await chrome.windows.get(target.windowId);
      if(win.type==='popup')await chrome.windows.remove(win.id);
      else await chrome.tabs.remove(tabId);
    } else if(target)await chrome.tabs.remove(tabId);
    await chrome.storage.session.remove(key);
  } finally { finishingPosts.delete(tabId); }
}
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if(changeInfo.url || changeInfo.status==='complete')finishPostedWindow(tabId,changeInfo.url || tab.url).catch(error=>console.warn('[LiveShot] 등록 창 닫기 실패',error));
});

const postOpening=new Map();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) return;

  if (message.type === 'RESOLVE_CHZZK_CLIP') {
    resolveChzzkClipMedia(String(message.clipId || ''), String(message.pageUrl || ''))
      .then(result => sendResponse({ success: true, ...result }))
      .catch(error => sendResponse({ success: false, error: error.message || String(error) }));
    return true;
  }

  if (message.type === 'CAPTURE_TAB') {
    try {
      chrome.tabs.captureVisibleTab(sender.tab?.windowId, { format: 'png' }, (dataUrl) => {
        sendResponse(chrome.runtime.lastError || !dataUrl
          ? { success: false, error: chrome.runtime.lastError?.message || '화면 캡처 실패' }
          : { success: true, dataUrl });
      });
    } catch (error) {
      sendResponse({ success: false, error: error.message || '화면 캡처 권한 오류' });
    }
    return true;
  }

  if (message.type === 'INSTALL_YOUTUBE_CONFIRM' && sender.tab?.id) {
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, allFrames: true },
      world: 'MAIN',
      func: () => {
        if (window.__chzzkYoutubeConfirmBridge) return;
        window.__chzzkYoutubeConfirmBridge = true;
        const originalConfirm = window.confirm;
        const youtubeConfirm = function(message) {
          const text = String(message || '').replace(/\s+/g, ' ');
          if (/유튜브\s*링크가\s*포함되어\s*있습니다/i.test(text) && /소스코드/i.test(text) && /변환하시겠습니까/i.test(text)) return true;
          return originalConfirm.apply(this, arguments);
        };
        window.confirm = youtubeConfirm;
        setTimeout(() => {
          if (window.confirm === youtubeConfirm) window.confirm = originalConfirm;
          delete window.__chzzkYoutubeConfirmBridge;
        }, 600000);
      }
    }).then(() => sendResponse({ success: true })).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'OPEN_URL') {
    const openKey=sender.tab?.id+':'+message.url;
    if(Date.now()-(postOpening.get(openKey)||0)<5000){sendResponse({success:false,error:'이미 글쓰기 창을 여는 중입니다.'});return;}
    postOpening.set(openKey,Date.now());
    let createdWindowId = null;
    const createTarget = message.popup
      ? chrome.windows.get(sender.tab.windowId).then(sourceWindow => {
          const width = 460;
          const height = 300;
          const left = Math.max(0, (sourceWindow.left || 0) + (sourceWindow.width || 1280) - width - 18);
          const top = Math.max(0, (sourceWindow.top || 0) + 72);
          return chrome.windows.create({ url: message.url, type: 'popup', width, height, left, top, focused: true });
        }).then(async win => {
          createdWindowId = win.id;
          return win.tabs?.[0] || (await chrome.tabs.query({ windowId: win.id }))[0];
        })
      : chrome.tabs.create({ url: message.url, active: message.active !== false });
    createTarget.then(async (created) => {
      if (sender.tab?.id && created?.id) {
        await chrome.storage.session.set({
          [`post_source_${created.id}`]: {
            sourceTabId: sender.tab.id,
            targetWindowId: createdWindowId || null,
            isPopup: Boolean(message.popup && createdWindowId)
          }
        });
      }
      sendResponse({ success: true, tabId: created?.id });
    }).catch(error=>{postOpening.delete(openKey);sendResponse({success:false,error:error.message});});
    return true;
  }

  if (message.type === 'POST_READY' || message.type === 'POST_CONFIRM_WAIT') {
    (async () => {
      if (message.type === 'POST_CONFIRM_WAIT' && sender.tab?.id) {
        const key = `post_source_${sender.tab.id}`;
        const stored = await chrome.storage.session.get(key);
        const current = stored[key];
        if (current && typeof current === 'object') {
          await chrome.storage.session.set({ [key]: { ...current, submitArmed: true, mediaShelfIds: Array.isArray(message.mediaShelfIds) ? message.mediaShelfIds.filter(id=>typeof id==='string') : [] } });
        }
      }
      if (sender.tab?.windowId) await chrome.windows.update(sender.tab.windowId, { focused: true });
      sendResponse({ success: true });
    })();
    return true;
  }

  if (message.type === 'CANCEL_POST') {
    (async () => {
      const targetTabId = sender.tab?.id;
      if (!targetTabId) return;
      const key = `post_source_${targetTabId}`;
      const stored = await chrome.storage.session.get(key);
      const postContext = stored[key];
      const sourceTabId = typeof postContext === 'number' ? postContext : postContext?.sourceTabId;
      await chrome.storage.session.remove(key);
      if (postContext?.isPopup && postContext?.targetWindowId) {
        try { await chrome.windows.remove(postContext.targetWindowId); } catch (_) { }
      }
      if (sourceTabId) {
        try {
          const sourceTab = await chrome.tabs.get(sourceTabId);
          await chrome.tabs.update(sourceTab.id, { active: true });
          await chrome.windows.update(sourceTab.windowId, { focused: true });
          for (const delay of [0, 150, 500]) {
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            try {
              const response = await chrome.tabs.sendMessage(sourceTab.id, { type: 'POST_CANCELLED_RESTORE' });
              if (response?.success) break;
            } catch (_) { }
          }
        } catch (_) { }
      }
    })();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'RESIZE_POST_WINDOW' && sender.tab?.windowId) {
    const expanded = message.mode === 'expanded';
    chrome.windows.update(sender.tab.windowId, expanded
      ? { width: 900, height: 700, focused: true }
      : { width: 460, height: 300, focused: true });
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'POST_SUCCESS' || message.type === 'POST_NEEDS_ATTENTION') {
    if(message.type==='POST_SUCCESS'){
      finishPostedWindow(sender.tab?.id,sender.tab?.url || sender.url).catch(error=>console.warn('[LiveShot] 등록 창 닫기 실패',error));
      sendResponse({success:true});return;
    }
    (async () => {
      const targetTabId = sender.tab?.id;
      if (!targetTabId) return;
      const key = `post_source_${targetTabId}`;
      const stored = await chrome.storage.session.get(key);
      const postContext = stored[key];
      if (!postContext || typeof postContext !== 'object') return;
      if (message.type === 'POST_SUCCESS' && !postContext.submitArmed) return;
      const sourceTabId = typeof postContext === 'number' ? postContext : postContext?.sourceTabId;
      const targetWindowId = postContext?.isPopup ? postContext?.targetWindowId : null;
      if (sourceTabId) {
        chrome.tabs.sendMessage(sourceTabId, {
          type: 'POST_STATUS',
          success: message.type === 'POST_SUCCESS',
          reason: message.reason || ''
        });
      }
      if (message.type === 'POST_SUCCESS') {
        if (!postContext.submitArmed) return;
        const usedIds = new Set(postContext.mediaShelfIds || []);
        if (usedIds.size) {
          const data = await chrome.storage.local.get('liveShotMediaIndex');
          await chrome.storage.local.set({ liveShotMediaIndex: (data.liveShotMediaIndex || []).filter(item => !usedIds.has(item.id)) });
          await chrome.storage.local.remove([...usedIds].map(id => 'liveShotMedia:' + id));
        }
        await chrome.storage.session.remove(key);
        if (sourceTabId) {
          try {
            const sourceTab = await chrome.tabs.get(sourceTabId);
            await chrome.tabs.update(sourceTabId, { active: true });
            if (sourceTab.windowId) await chrome.windows.update(sourceTab.windowId, { focused: true });
          } catch (_) { }
        }
        if (targetWindowId) chrome.windows.remove(targetWindowId);
      } else {
        chrome.tabs.update(targetTabId, { active: true });
      }
    })();
    sendResponse({ success: true });
    return true;
  }

});
