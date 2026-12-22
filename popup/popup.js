const DEFAULT = { id: 'virtual_streamer', name: '버츄얼 스트리머 미니 갤러리', url: 'https://gall.dcinside.com/mini/board/lists/?id=virtual_streamer' };
let destinations = [], selected = '', dccons = [], dcconFolders = ['기본'], dcconFolderCovers = {}, dcconPreviewCache = {}, dcconPackageSettings = {}, dcconExpandedPackage = '';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(message) { $('toast').textContent = message; setTimeout(() => $('toast').textContent = '', 1800); }
function normalize(raw) { try { const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); return url.hostname.endsWith('dcinside.com') ? url.toString() : ''; } catch { return ''; } }
async function detectGalleryName(url) {
  try {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error();
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const raw = doc.querySelector('.page_head h2, .gall_tit, .minor_ranking_box h3')?.textContent || doc.querySelector('meta[property="og:title"]')?.content || doc.title || '';
    const name = cleanGalleryName(raw.replace(/\s*[-|]\s*(커뮤니티 포털\s*)?디시인사이드.*$/i, ''));
    if (name) return name;
  } catch (_) { }
  try { return new URL(url).searchParams.get('id') || '새 갤러리'; } catch { return '새 갤러리'; }
}
function cleanGalleryName(name) { return String(name || '').replace(/(갤러리)\s*(마이너|미니)\s*$/gi, '$1').replace(/\s+(마이너|미니)(?=\s*갤러리|\s*$)/gi, '').replace(/\s+/g, ' ').trim(); }
function dcconImageUrl(value) { if (!value) return ''; try { return new URL(String(value), 'https://gall.dcinside.com').href; } catch (_) { return ''; } }
async function save() { await chrome.storage.sync.set({ galleryDestinations: destinations, selectedGalleryUrl: selected }); render(); }
async function saveDccons() { await chrome.storage.local.set({ dcconFavorites: dccons, dcconFolders, dcconFolderCovers, dcconPackageSettings }); renderDccons(); }
function validDcconUrl(raw) { try { const url = new URL(raw); return url.hostname.endsWith('dcinside.com') && /\/dccon\.php$/i.test(url.pathname) ? url.href : ''; } catch { return ''; } }
function numericKeys(value) {
  return new Set(Array.from(String(value || '').matchAll(/\d+/g), match => match[0].replace(/^0+(?=\d)/, '')));
}
async function imageFileToPreview(file) {
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) {
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 192 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d'); context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high'; context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .92));
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob || file); });
}
function parseDcconHtmlList(raw) {
  const cleaned = String(raw || '').replace(/\\([<_])/g, '$1');
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');
  return Array.from(doc.querySelectorAll('img.written_dccon, img[src*="dccon.php"]')).map(image => {
    let src = image.getAttribute('src') || '';
    const markdownUrl = src.match(/^\[[^\]]+\]\((https?:\/\/[^)]+)\)$/i);
    if (markdownUrl) src = markdownUrl[1];
    src = validDcconUrl(src);
    if (!src) return null;
    return { url: src, name: image.getAttribute('conalt') || image.getAttribute('con_alt') || image.getAttribute('alt') || image.getAttribute('title') || '디시콘', detail: image.getAttribute('detail') || '' };
  }).filter(Boolean);
}
async function loadDcconPreview(url) {
  if (dcconPreviewCache[url]) return dcconPreviewCache[url];
  try {
    const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) return '';
    const blob = await response.blob();
    const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    dcconPreviewCache[url] = dataUrl;
    await chrome.storage.local.set({ dcconPreviewCache });
    return dataUrl;
  } catch (_) { return ''; }
}
function renderDccons() {
  const previousScroll = $('dccon-vault-list').querySelector('.dccon-vault-table-wrap')?.scrollTop || 0;
  const groups = new Map();
  for (const item of dccons) {
    const key = item.package_idx ? String(item.package_idx) : `manual:${item.folder || '기본'}`;
    if (!groups.has(key)) groups.set(key, { key, title: item.packageTitle || item.package_title || item.name || '수동 등록', creator: item.creator || item.author || '—', cover: item.packageCoverUrl || item.url, items: [] });
    groups.get(key).items.push(item);
  }
  const packages = [...groups.values()];
  packages.forEach((pack, index) => {
    if (!dcconPackageSettings[pack.key]) dcconPackageSettings[pack.key] = { enabled: true, order: index, title: pack.title, creator: pack.creator, cover: pack.cover };
    else dcconPackageSettings[pack.key] = { ...dcconPackageSettings[pack.key], title: pack.title, creator: pack.creator, cover: pack.cover };
  });
  packages.sort((a, b) => Number(dcconPackageSettings[a.key].order ?? 0) - Number(dcconPackageSettings[b.key].order ?? 0));
  const used = packages.filter(pack => dcconPackageSettings[pack.key].enabled !== false);
  const unused = packages.length - used.length;
  const filter = $('dccon-vault-filter');
  filter.querySelector('[value="used"]').textContent = `사용 (${used.length})`;
  filter.querySelector('[value="unused"]').textContent = `미사용 (${unused})`;
  filter.querySelector('[value="all"]').textContent = `전체 (${packages.length})`;
  $('dccon-count').textContent = `${used.length}/${packages.length} 사용`;
  const mode = filter.value || 'used';
  const visible = packages.filter(pack => mode === 'all' || (mode === 'used') === (dcconPackageSettings[pack.key].enabled !== false));
  $('dccon-vault-list').innerHTML = `<div class="dccon-vault-table-wrap"><table class="dccon-vault-table"><thead><tr><th>사용</th><th></th><th>디시콘명</th><th>구분</th><th>순서</th></tr></thead><tbody>${visible.map(pack => {
    const setting = dcconPackageSettings[pack.key];
    const cover = dcconPreviewCache[pack.cover] || pack.cover;
    const enabled = setting.enabled !== false;
    const expanded = dcconExpandedPackage === pack.key;
    const itemList = expanded ? `<tr class="dccon-vault-details"><td colspan="5"><div class="dccon-vault-items">${pack.items.map(item => `<button type="button" data-vault-favorite="${esc(item.url)}" title="${esc(item.name)} 즐겨찾기" aria-label="${esc(item.name)} 즐겨찾기" class="dccon-vault-item ${item.favorite ? 'favorite' : ''}"><img src="${esc(dcconPreviewCache[item.url] || item.url)}" alt="${esc(item.name)}"></button>`).join('')}</div></td></tr>` : '';
    return `<tr class="dccon-vault-row ${expanded ? 'expanded' : ''}" draggable="true" data-vault-package="${esc(pack.key)}"><td><input type="checkbox" data-vault-enabled="${esc(pack.key)}" ${enabled ? 'checked' : ''} aria-label="${esc(pack.title)} 사용"></td><td><img src="${esc(cover)}" alt=""></td><td class="vault-name" title="${esc(pack.title)}">${esc(pack.title)}</td><td>${enabled ? '사용' : '미사용'}</td><td><button type="button" class="dccon-vault-grip" title="드래그하여 순서 변경">☰</button></td></tr>${itemList}`;
  }).join('') || '<tr><td colspan="5" class="dccon-vault-empty">표시할 디시콘이 없습니다.</td></tr>'}</tbody></table></div>`;
  const tableWrap = $('dccon-vault-list').querySelector('.dccon-vault-table-wrap');
  if (tableWrap) tableWrap.scrollTop = previousScroll;
  $('dccon-vault-list').querySelectorAll('[data-vault-enabled]').forEach(input => input.onchange = async () => {
    const setting = dcconPackageSettings[input.dataset.vaultEnabled];
    if (input.checked && setting.enabled === false && used.length >= 150) { input.checked = false; return toast('사용 디시콘은 최대 150개까지 설정할 수 있습니다.'); }
    setting.enabled = input.checked;
    await saveDccons();
  });
  $('dccon-vault-list').querySelectorAll('[data-vault-package]').forEach(row => row.onclick = event => {
    if (event.target.closest('input,button')) return;
    dcconExpandedPackage = dcconExpandedPackage === row.dataset.vaultPackage ? '' : row.dataset.vaultPackage;
    renderDccons();
  });
  $('dccon-vault-list').querySelectorAll('[data-vault-favorite]').forEach(button => button.onclick = async event => {
    event.stopPropagation();
    const item = dccons.find(entry => entry.url === button.dataset.vaultFavorite);
    if (!item) return;
    item.favorite = !item.favorite;
    await chrome.storage.local.set({ dcconFavorites: dccons });
    renderDccons();
  });
  let draggedKey = '';
  $('dccon-vault-list').querySelectorAll('[data-vault-package]').forEach(row => {
    row.ondragstart = event => { draggedKey = row.dataset.vaultPackage; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', draggedKey); };
    row.ondragover = event => { event.preventDefault(); row.classList.add('drag-over'); };
    row.ondragleave = () => row.classList.remove('drag-over');
    row.ondrop = async event => {
      event.preventDefault(); row.classList.remove('drag-over');
      const source = event.dataTransfer.getData('text/plain') || draggedKey; const target = row.dataset.vaultPackage;
      if (!source || source === target) return;
      const order = packages.map(pack => pack.key); const from = order.indexOf(source); const to = order.indexOf(target);
      if (from < 0 || to < 0) return;
      order.splice(to, 0, order.splice(from, 1)[0]);
      order.forEach((key, index) => { dcconPackageSettings[key].order = index; });
      draggedKey = ''; await saveDccons();
    };
  });
}
function render() {
  $('count').textContent = `${destinations.length}개 등록됨`;
  $('list').innerHTML = destinations.map((d, i) => `<div class="item ${d.url === selected ? 'active' : ''}"><div class="info"><b>${esc(d.name)}</b><small>${esc(d.url)}</small></div><div class="actions"><button class="use" data-use="${i}">${d.url === selected ? '선택됨' : '선택'}</button>${destinations.length > 1 ? `<button data-del="${i}">삭제</button>` : ''}</div></div>`).join('');
  document.querySelectorAll('[data-use]').forEach(button => button.onclick = async () => { selected = destinations[+button.dataset.use].url; await save(); toast('기본 갤러리를 변경했습니다.'); });
  document.querySelectorAll('[data-del]').forEach(button => button.onclick = async () => { const removed = destinations.splice(+button.dataset.del, 1)[0]; if (selected === removed.url) selected = destinations[0].url; await save(); toast('갤러리를 삭제했습니다.'); });
}
(async () => {
  const saved = await chrome.storage.sync.get({ galleryDestinations: [DEFAULT], selectedGalleryUrl: DEFAULT.url, dcconFavorites: [], dcconFolders: ['기본'], dcconFolderCovers: {}, showQuickWidget: true, showYoutubeQuickWidget: true });
  const localSaved = await chrome.storage.local.get({ dcconPreviewCache: {}, dcconFavorites: null, dcconFolders: null, dcconFolderCovers: null, dcconPackageSettings: {} });
  destinations = (saved.galleryDestinations?.length ? saved.galleryDestinations : [DEFAULT]).map(item => ({ ...item, name: cleanGalleryName(item.name) }));
  selected = saved.selectedGalleryUrl || destinations[0].url;
  dccons = Array.isArray(localSaved.dcconFavorites) ? localSaved.dcconFavorites : (Array.isArray(saved.dcconFavorites) ? saved.dcconFavorites : []);
  dcconFolders = Array.isArray(localSaved.dcconFolders) ? localSaved.dcconFolders : (Array.isArray(saved.dcconFolders) ? saved.dcconFolders : ['기본']);
  if (dcconFolders.includes('디시콘 목록')) {
    dcconFolders = dcconFolders.filter(folder => folder !== '디시콘 목록');
    dccons = dccons.filter(item => item.folder !== '디시콘 목록');
  }
  dcconFolders = dcconFolders.filter(folder => dccons.some(item => (item.folder || '기본') === folder));
  dcconFolderCovers = localSaved.dcconFolderCovers && typeof localSaved.dcconFolderCovers === 'object' ? localSaved.dcconFolderCovers : (saved.dcconFolderCovers && typeof saved.dcconFolderCovers === 'object' ? saved.dcconFolderCovers : {});
  dcconPreviewCache = localSaved.dcconPreviewCache || {};
  dcconPackageSettings = localSaved.dcconPackageSettings && typeof localSaved.dcconPackageSettings === 'object' ? localSaved.dcconPackageSettings : {};
  $('insert-hyperlink').checked = (await chrome.storage.sync.get('insertHyperlink')).insertHyperlink !== false;
  $('show-chzzk').checked = saved.showQuickWidget;
  $('show-youtube').checked = saved.showYoutubeQuickWidget;
  render();
  renderDccons();
  await chrome.storage.local.set({ dcconFavorites: dccons, dcconFolders, dcconFolderCovers, dcconPackageSettings });
  await chrome.storage.sync.remove(['dcconFavorites', 'dcconFolders', 'dcconFolderCovers']);
  await chrome.storage.sync.set({ galleryDestinations: destinations });
})();
$('dccon-vault-filter').onchange = () => renderDccons();
$('dccon-sync').onclick = async event => {
  const button = event.currentTarget; button.disabled = true; button.textContent = '동기화 중';
  try {
    const result = await chrome.runtime.sendMessage({ type: 'SYNC_DCCON_LIBRARY', galleryUrl: selected });
    if (!result?.ok || !Array.isArray(result.data?.packages)) throw new Error(result?.error || '디시콘 목록을 불러오지 못했습니다. 디시 로그인 상태를 확인해 주세요.');
    dccons = result.data.dcconFavorites;
    dcconFolders = result.data.dcconFolders;
    dcconPackageSettings = result.data.dcconPackageSettings;
    renderDccons(); toast(`디시콘 ${result.data.packages.length}개 묶음을 동기화했습니다.`);
  } catch (error) { toast(error.message || '디시콘 동기화에 실패했습니다.'); }
  finally { await chrome.runtime.sendMessage({ type: 'RELEASE_DCCON_CONTEXT' }).catch(() => {}); button.disabled = false; button.textContent = '동기화'; }
};
$('insert-hyperlink').onchange = event => chrome.storage.sync.set({ insertHyperlink: event.target.checked });
$('show-chzzk').onchange = event => chrome.storage.sync.set({ showQuickWidget: event.target.checked });
$('show-youtube').onchange = event => chrome.storage.sync.set({ showYoutubeQuickWidget: event.target.checked });
$('add').onclick = async () => {
  const url = normalize($('url').value.trim());
  if (!url) return toast('올바른 디시인사이드 URL을 입력하세요.');
  $('add').disabled = true;
  $('add').textContent = '확인 중';
  const name = await detectGalleryName(url);
  const old = destinations.find(destination => destination.url === url);
  if (old) old.name = name;
  else destinations.push({ id: `custom_${Date.now()}`, name, url });
  selected = url;
  $('url').value = '';
  await save();
  $('add').disabled = false;
  $('add').textContent = '등록';
  toast(`'${name}' 갤러리를 등록했습니다.`);
};
