const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../bilibili-quickdo.user.js'), 'utf8');

function run(ready, initialScreen = 'wide', initialValues = [], fetchAccount = async () => ({
    ok: true, json: async () => ({ code: 0, data: { isLogin: true, vipStatus: 0 } }),
})) {
    class Element extends EventTarget {
        static ELEMENT_NODE = 1;
        nodeType = 1;
        className = '';
        isConnected = true;
        readyState = 3;
        paused = true;
        muted = false;
        style = { setProperty() {} };
        querySelectorAll() { return []; }
        play() { this.paused = false; }
        pause() { this.paused = true; }
    }
    const video = new Element();
    const input = new Element();
    const control = new Element();
    const area = new Element();
    const sender = new Element();
    const container = new Element();
    container.attributes = { 'data-screen': { value: initialScreen } };
    const document = new Element();
    document.body = new Element();
    const nodes = new Map();
    document.querySelectorAll = selector => nodes.get(selector) || [];
    // 忠实模拟 UI.addStyle/removeStyle 对 <style> 节点的增删，便于断言样式是否重复累积。
    const head = new Element();
    head.insertAdjacentHTML = (where, html) => {
        const match = html.match(/<style(?: id=([\w-]+))?[^>]*>([\s\S]*)<\/style>/);
        if (!match) return;
        const [, id, css] = match;
        if (!id) return;
        const style = new Element();
        style.textContent = css;
        style.parentNode = {
            removeChild() {
                const current = nodes.get(`#${id}`) || [];
                const index = current.indexOf(style);
                index > -1 && current.splice(index, 1);
                nodes.set(`#${id}`, current);
            },
        };
        nodes.set(`#${id}`, (nodes.get(`#${id}`) || []).concat(style));
    };
    nodes.set('head', [head]);
    function mount(player = video) {
        nodes.set('#bilibili-player video', [player]);
        nodes.set('#bilibili-player .bpx-player-container', [container]);
        nodes.set('.bpx-player-container', [container]);
        nodes.set('.bpx-player-control-wrap', [control]);
        nodes.set('.bpx-player-video-area', [area]);
        nodes.set('.bpx-player-sending-area', [sender]);
        nodes.set('input.bpx-player-dm-input', [input]);
    }
    if (ready) mount();
    const observers = [];
    const calls = { panel: 0, start: 0, hide: 0, resize: 0, input: 0, reads: 0 };
    const storedValues = new Map(initialValues);
    const warnings = [];
    let modules;
    let layout;
    const window = new Element();
    const context = {
        document, window, Node: Element, NodeList: Array, Event, setTimeout, clearTimeout,
        GM_getValue: key => {
            calls.reads++;
            return storedValues.get(key);
        },
        GM_setValue: (key, value) => storedValues.set(key, value),
        console: { log() {}, warn(message) { warnings.push(message); }, error(message, error) { throw error; } },
        fetch(url, options) {
            assert.equal(url, 'https://api.bilibili.com/x/web-interface/nav');
            assert.equal(options.credentials, 'include');
            return fetchAccount();
        },
        MutationObserver: class {
            constructor(callback) { observers.push(this); this.callback = callback; }
            observe(target, options) { this.options = options; }
        },
        testSetup(objects) {
            modules = objects;
            // 保存原始实现供行为断言使用，随后覆盖掉有副作用的调用。
            layout = {
                bottomTitle: objects.UI.bottomTitle,
                adjustUI: objects.AUTOMATON.adjustUI,
                hideSenderBar: objects.UI.hideSenderBar,
                videoQuality: objects.AUTOMATON.videoQuality,
            };
            objects.UI.hideSenderBar = () => calls.hide++;
            objects.UI.bottomTitle = () => {};
            objects.AUTOMATON.moreDescribe = () => {};
            objects.AUTOMATON.playStartMode = () => calls.start++;
            objects.AUTOMATON.videoQuality = () => {};
            objects.AUTOMATON.adjustUI = () => calls.resize++;
            objects.CONTROLLER.hideDanmuInput = () => calls.input++;
            objects.SETTING_PANEL.newSettingPanel = function () {
                calls.panel++;
                this.settingPanel = [new Element()];
            };
            objects.SETTING_PANEL.addCheckboxSettingItem = () => {};
            objects.SETTING_PANEL.addInputSettingItem = () => {};
        },
    };
    const marker = '    new MutationObserver((mutations, observer) => {';
    assert.ok(source.includes(marker), 'bootstrap observer must exist');
    vm.runInNewContext(source.replace(marker,
        '    testSetup({H5_PLAYER, CONTROLLER, AUTOMATON, SETTING_PANEL, STORAGE, UI, q});\n' + marker), context);
    const mutate = (records = []) => observers[0].callback(records);
    const mutateAttributes = (records = [{ target: container }]) => observers[1].callback(records);
    return {
        video, input, container, nodes, document, window, modules, layout, calls,
        storedValues, warnings, mount, mutate, mutateAttributes, observers, Element,
    };
}

const page = run(true);
assert.equal(page.calls.panel, 1, 'an already-mounted player must initialize without header-v2');
assert.equal(page.calls.start, 1, 'already-loaded media must apply startup settings');
page.mutate();
page.mutate();
assert.equal(page.calls.panel, 1, 'DOM updates must not duplicate the settings panel');
assert.equal(page.calls.start, 1, 'DOM updates must not repeat startup settings');
const enter = new Event('keydown');
Object.defineProperty(enter, 'keyCode', { value: 13 });
page.input.dispatchEvent(enter);
assert.equal(page.calls.input, 1, 'danmaku input must have only one Enter handler');

const replacement = new page.Element();
page.mount(replacement);
page.mutate();
assert.equal(page.modules.H5_PLAYER.h5Player[0], replacement, 'replaced video must be rebound');
assert.equal(page.calls.panel, 1, 'video replacement must reuse the connected panel');
const before = page.calls.start;
replacement.dispatchEvent(new Event('loadeddata'));
assert.equal(page.calls.start, before + 1, 'new media must receive startup settings');
replacement.duration = 100;
replacement.currentTime = 37;
const commandOne = new Event('keydown', { cancelable: true });
Object.defineProperty(commandOne, 'keyCode', { value: 49 });
Object.defineProperty(commandOne, 'metaKey', { value: true });
page.document.dispatchEvent(commandOne);
assert.equal(replacement.currentTime, 37, 'Command+1 must not seek the video');
assert.equal(commandOne.defaultPrevented, false, 'Command+1 must remain available to the browser');
const one = new Event('keydown', { cancelable: true });
Object.defineProperty(one, 'keyCode', { value: 49 });
page.document.dispatchEvent(one);
assert.equal(replacement.currentTime, 10, 'plain 1 must still seek to 10%');
page.window.dispatchEvent(new Event('resize'));
assert.equal(page.calls.resize, 1, 'video replacement must not duplicate resize handlers');
page.mutateAttributes();
assert.equal(page.calls.resize, 2, 'screen changes must still adjust the UI');
const mute = new Event('keydown', { cancelable: true });
Object.defineProperty(mute, 'keyCode', { value: 77 });
page.document.dispatchEvent(mute);
assert.equal(replacement.muted, true, 'one shortcut must perform exactly one action on the new video');
page.nodes.set('input:focus, textarea:focus', [page.input]);
page.document.dispatchEvent(mute);
assert.equal(replacement.muted, true, 'shortcuts must not run while typing');
page.nodes.delete('input:focus, textarea:focus');
page.modules.SETTING_PANEL.settingPanel[0].isConnected = false;
page.mutate();
assert.equal(page.calls.panel, 2, 'a removed settings panel must be recreated');
assert.equal(page.calls.start, before + 1, 'panel recreation must not rebind the same video');

const target = new page.Element();
target.className = 'bpx-player-control-bottom-right';
page.mutate([{ target, addedNodes: [] }]);
page.mutate([{ target, addedNodes: [{ nodeType: 3 }] }]);

const delayed = run(false);
assert.equal(delayed.calls.panel, 0, 'wait until the player is mounted');
delayed.mutateAttributes();
assert.equal(delayed.calls.resize, 0, 'screen changes must wait for player initialization');
delayed.mount();
delayed.nodes.delete('.bpx-player-control-wrap');
delayed.mutate();
assert.equal(delayed.calls.panel, 0, 'wait until player controls are mounted');
delayed.video.readyState = 0;
delayed.mount();
delayed.mutate();
assert.equal(delayed.calls.panel, 1, 'initialize when the player becomes ready');
assert.equal(delayed.calls.start, 0, 'wait for media data before applying startup settings');
delayed.video.dispatchEvent(new Event('loadeddata'));
assert.equal(delayed.calls.start, 1);

const title = new page.Element();
const playerWrap = new page.Element();
const children = [title, playerWrap];
title.parentNode = { insertBefore() { assert.fail('title layout must not move native DOM nodes'); } };
page.nodes.set('#viewbox_report', [title]);
page.nodes.set('#playerWrap', [playerWrap]);
const styles = [];
page.modules.UI.addStyle = (css, id) => styles.push({ css, id });
page.layout.bottomTitle.call(page.modules.UI);
page.layout.bottomTitle.call(page.modules.UI);
assert.deepEqual(children, [title, playerWrap], 'native DOM order must be preserved');
assert.equal(styles.length, 1, 'title layout must reuse its stylesheet');

page.window.scrollY = 200;
page.window.scrollX = 30;
page.document.body.scrollTop = page.document.body.scrollLeft = 0;
replacement.getBoundingClientRect = () => ({ top: 1000 - page.window.scrollY, left: 150 - page.window.scrollX });
const player = new page.Element();
player.getBoundingClientRect = () => ({ top: 980 - page.window.scrollY, left: 150 - page.window.scrollX });
page.nodes.set('#bilibili-player', [player]);
assert.equal(page.modules.H5_PLAYER.offsetTop(), 980, 'use player outer edge and window scrolling instead of the inset video or body scrolling');
assert.equal(page.modules.q(replacement).offset().left, 150, 'horizontal document coordinates must include window scrolling');
const scrolls = [];
page.window.scrollTo = (left, top) => {
    scrolls.push({ left, top });
    page.window.scrollX = left;
    page.window.scrollY = top;
};
const headerContainer = new page.Element();
const screen = { value: 'wide' };
headerContainer.attributes = { 'data-screen': screen };
page.nodes.set('.bpx-player-container', [headerContainer]);
page.modules.CONTROLLER.playerSetOnTop();
assert.equal(scrolls.length, 0, 'do not scroll before navigation mounts');

const header = new page.Element();
const headerStyle = { position: 'fixed', display: 'block', visibility: 'visible' };
let headerHeight = 72;
header.ownerDocument = { defaultView: { getComputedStyle: () => ({ getPropertyValue: name => headerStyle[name] }) } };
header.getBoundingClientRect = () => ({ height: headerHeight });
page.nodes.set('.bili-header__bar', [header]);
page.modules.CONTROLLER.playerSetOnTop();
page.modules.CONTROLLER.playerSetOnTop();
assert.deepEqual(scrolls, [{ left: 0, top: 908 }, { left: 0, top: 908 }], 'one stable scroll per action must align below measured navigation');
headerHeight = 90;
screen.value = 'normal';
page.modules.CONTROLLER.playerSetOnTop();
assert.equal(scrolls.at(-1).top, 890, 'normal-mode shortcut must account for resized navigation');

for (const position of ['sticky', 'static']) {
    headerStyle.position = position;
    page.modules.CONTROLLER.playerSetOnTop();
    assert.equal(scrolls.at(-1).top, position === 'sticky' ? 890 : 0, 'preserve fixed, sticky and in-flow navigation');
}
const scrollCount = scrolls.length;
for (const mode of ['full', 'web']) {
    screen.value = mode;
    page.modules.CONTROLLER.playerSetOnTop();
}
screen.value = 'wide';
headerHeight = 0;
page.modules.CONTROLLER.playerSetOnTop();
headerHeight = 90;
headerStyle.display = 'none';
page.modules.CONTROLLER.playerSetOnTop();
headerStyle.display = 'block';
headerStyle.visibility = 'hidden';
page.modules.CONTROLLER.playerSetOnTop();
assert.equal(scrolls.length, scrollCount, 'fullscreen or unavailable navigation must not trigger positioning');

const nativeHeader = new page.Element();
nativeHeader.id = 'biliMainHeader';
const beforeMount = page.calls.resize;
page.mutate([{ target: nativeHeader, addedNodes: [header] }]);
assert.equal(page.calls.resize, beforeMount + 1, 'navigation mounting must retry deferred layout');
const oldHeader = new page.Element();
oldHeader.className = 'bili-header fixed-header';
oldHeader.classList = { remove() { assert.fail('native navigation classes must remain intact'); } };
page.nodes.set('.bili-header', [oldHeader]);
page.mutate([{ target: oldHeader, addedNodes: [] }]);

let returnToTop = false;
page.modules.UI.isWide = () => true;
page.modules.UI.ultraWidescreenCss = page.modules.UI.rConCss = () => {};
page.modules.AUTOMATON.checkPlayerSetting = key => key !== 'ultraWidescreen';
page.modules.CONTROLLER.scroll2Top = () => { returnToTop = true; };
page.modules.CONTROLLER.playerSetOnTop = () => assert.fail('return to top must take priority');
page.layout.adjustUI.call(page.modules.AUTOMATON);
assert.equal(returnToTop, true, 'existing positioning option priority must be preserved');

// 隐藏弹幕栏：反复隐藏只能留下一份样式，否则 display:none!important 无法被撤销。
const senderPage = run(true);
assert.equal(senderPage.modules.AUTOMATON.checkPlayerSetting('hideSenderBar'), false,
    'hiding the danmaku bar must be disabled by default');
assert.equal(senderPage.calls.hide, 0, 'the danmaku bar must remain visible on initial load by default');
const senderUI = senderPage.modules.UI;
const senderStyleCount = () => (senderPage.nodes.get('#qd-hideSenderBar') || []).length;
senderPage.layout.hideSenderBar.call(senderUI);
senderPage.layout.hideSenderBar.call(senderUI);
senderPage.layout.hideSenderBar.call(senderUI);
assert.equal(senderStyleCount(), 1, 'hiding the danmaku bar repeatedly must keep a single stylesheet');
senderUI.showSenderBar();
assert.equal(senderStyleCount(), 0, 'showing the danmaku bar must remove every hiding stylesheet');

// 灯光开关未渲染时，播放结束的其余默认行为不能被中断。
const endedPage = run(true);
const endedActions = [];
endedPage.modules.CONTROLLER.mode = mode => endedActions.push(`mode:${mode}`);
endedPage.modules.CONTROLLER.jumpContent = () => endedActions.push('jump');
// checked 表示「关灯」开关处于开启状态；ended 要开灯，因此开关亮着时应点击关闭一次。
const lightSwitch = new endedPage.Element();
lightSwitch.checked = true;
let lightClicks = 0;
lightSwitch.click = () => { lightClicks++; lightSwitch.checked = !lightSwitch.checked; };
endedPage.nodes.set('.bpx-player-ctrl-setting-lightoff input', [lightSwitch]);
endedPage.video.dispatchEvent(new Event('ended'));
assert.equal(lightClicks, 1, 'the ended handler must turn the light back on when it was off');
assert.deepEqual(endedActions, ['jump', 'mode:normal'], 'ended handlers must run in the documented order');
endedPage.nodes.delete('.bpx-player-ctrl-setting-lightoff input');
endedActions.length = 0;
assert.doesNotThrow(() => endedPage.video.dispatchEvent(new Event('ended')),
    'a missing light switch must not abort the ended handlers');
assert.deepEqual(endedActions, ['jump', 'mode:normal'],
    'ended handlers must still run when the light switch has not been rendered');

// 旧会员开关只迁移一次，关闭合并后的开关不能被旧值重新启用。
const legacyQuality = run(true, 'wide', [
    ['v1:startCheckbox:highQuality', 0], ['v1:startCheckbox:vipHighQuality', 1],
    ['v1:startCheckbox:vipHighQualityNot4K', 1],
]);
assert.equal(legacyQuality.modules.AUTOMATON.checkPlayingSetting('highQuality'), true);
assert.equal(legacyQuality.modules.AUTOMATON.startCheckbox.options.vipHighQuality, undefined);
assert.equal(legacyQuality.modules.STORAGE.get('startCheckbox', 'vipHighQuality', 0), 0);
assert.equal(legacyQuality.modules.AUTOMATON.checkPlayingSetting('vipHighQualityNot4K'), true);
legacyQuality.modules.STORAGE.save('startCheckbox', 'highQuality', 0);
const reloadedQuality = run(true, 'wide', [...legacyQuality.storedValues]);
assert.equal(reloadedQuality.modules.AUTOMATON.checkPlayingSetting('highQuality'), false);

async function testVideoQuality() {
    for (const [account, expected] of [
        [{ code: 0, data: { isLogin: true, vipStatus: 1 } }, '4K'],
        [{ code: 0, data: { isLogin: true, vipStatus: 0 } }, '1080P 高清'],
        [{ code: -101, data: { isLogin: false } }, '720P'],
    ]) {
        let requests = 0;
        const page = run(true, 'wide', [], async () => {
            requests++;
            return { ok: true, json: async () => account };
        });
        const clicks = [];
        const items = ['4K', '1080P 高码率', '1080P 高清', '720P', '自动'].map((text, index) => {
            const item = new page.Element();
            item.textContent = text;
            item.attributes = { 'data-value': { value: String([120, 112, 80, 64, 0][index]) } };
            item.querySelectorAll = selector => {
                const badge = selector.endsWith('bigvip') ? index < 2 :
                    selector.endsWith('needlogin') && index === 2 && !account.data.isLogin;
                return badge ? [new page.Element()] : [];
            };
            item.click = () => {
                clicks.push(text);
                items.forEach(e => { e.className = e === item ? 'bpx-state-active' : ''; });
            };
            return item;
        });
        page.nodes.set('.bpx-player-ctrl-quality-menu-item', items);
        const pick = () => page.layout.videoQuality.call(page.modules.AUTOMATON);
        await Promise.all([pick(), pick()]);
        assert.deepEqual(clicks, [expected], 'select the highest permitted tier without duplicate clicks');
        assert.equal(requests, 1, 'share the account request across concurrent selections');
        await pick();
        assert.deepEqual(clicks, [expected], 'do not reselect the active tier after loadeddata');
        items.forEach(item => { item.disabled = true; });
        items[4].disabled = false;
        await pick();
        assert.deepEqual(clicks, [expected], 'do not select automatic mode when no fixed tier is available');
        items.forEach(item => { item.disabled = false; });

        if (account.data.vipStatus === 1) {
            page.modules.STORAGE.save('startCheckbox', 'vipHighQualityNot4K', 1);
            await pick();
            assert.equal(clicks.at(-1), '1080P 高码率', 'keep the existing 4K exclusion preference');
            items[1].attributes['aria-disabled'] = { value: 'true' };
            await pick();
            assert.equal(clicks.at(-1), '1080P 高清', 'skip disabled tiers even for members');
            delete items[1].attributes['aria-disabled'];
        }
        page.modules.STORAGE.save('startCheckbox', 'highQuality', 0);
        clicks.length = 0;
        await pick();
        assert.deepEqual(clicks, [], 'disabled automation must leave the current quality alone');
        assert.equal(requests, 1);
    }

    for (const response of [
        () => Promise.reject(new Error('network unavailable')),
        async () => ({ ok: false, status: 503 }),
        async () => ({ ok: true, json: async () => ({ code: 0, data: {} }) }),
    ]) {
        const page = run(true, 'wide', [], response);
        const item = new page.Element();
        item.querySelectorAll = () => [new page.Element()];
        item.click = () => assert.fail('unknown account status must not change quality');
        page.nodes.set('.bpx-player-ctrl-quality-menu-item', [item]);
        await page.layout.videoQuality.call(page.modules.AUTOMATON);
        assert.equal(page.warnings.length, 1, 'report account lookup failures without interrupting playback');
    }

    let resolveAccount;
    const pending = run(true, 'wide', [], () => new Promise(resolve => { resolveAccount = resolve; }));
    const oldItem = new pending.Element();
    oldItem.querySelectorAll = () => [new pending.Element()];
    oldItem.click = () => assert.fail('do not click a detached menu after account lookup');
    pending.nodes.set('.bpx-player-ctrl-quality-menu-item', [oldItem]);
    const picking = pending.layout.videoQuality.call(pending.modules.AUTOMATON);
    pending.nodes.set('.bpx-player-ctrl-quality-menu-item', []);
    resolveAccount({ ok: true, json: async () => ({ code: 0, data: { isLogin: true, vipStatus: 1 } }) });
    await picking;
    const refreshed = run(true, 'wide', [], () => new Promise(resolve => { resolveAccount = resolve; }));
    const waitingItem = new refreshed.Element();
    waitingItem.querySelectorAll = () => [new refreshed.Element()];
    waitingItem.click = () => assert.fail('respect settings changed during account lookup');
    refreshed.nodes.set('.bpx-player-ctrl-quality-menu-item', [waitingItem]);
    const disabledWhileWaiting = refreshed.layout.videoQuality.call(refreshed.modules.AUTOMATON);
    refreshed.modules.STORAGE.save('startCheckbox', 'highQuality', 0);
    resolveAccount({ ok: true, json: async () => ({ code: 0, data: { isLogin: true, vipStatus: 1 } }) });
    await disabledWhileWaiting;
    pending.modules.STORAGE.save('startCheckbox', 'highQuality', 0);
    pending.nodes.set('.bpx-player-ctrl-quality-menu-item', [oldItem]);
    await pending.layout.videoQuality.call(pending.modules.AUTOMATON);
}

// 侧栏：宽屏偏移、小窗保持、普通模式撤销。
const sidebar = run(true);
const sidebarUI = sidebar.modules.UI;
// 每个 run() 是独立的 vm 上下文，其 UI 实例互不影响，无需额外还原 isWide。
sidebarUI.isBottomTitle = true;
sidebarUI.ultraWidescreenCss = () => {};
sidebar.modules.AUTOMATON.adjustUI = sidebar.layout.adjustUI;
const positioning = [];
sidebar.modules.CONTROLLER.playerSetOnTop = () => positioning.push('player');
sidebar.modules.CONTROLLER.scroll2Top = () => positioning.push('top');
let placeholderHeight = 650;
const placeholder = new sidebar.Element();
placeholder.ownerDocument = { defaultView: { getComputedStyle: () => ({
    getPropertyValue: name => name === 'height' ? `${placeholderHeight}px` : '',
}) } };
sidebar.nodes.set('#playerWrap', [placeholder]);
sidebar.video.ownerDocument = { defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '180px' }) } };
const sidebarMargin = () => sidebar.nodes.get('#qd-rCon')?.[0].textContent.match(/\.right-container\{margin-top:(\d+)px/)[1];
// 不带 oldValue：新的实现按当前状态判断，不应依赖属性变更记录。
const changeScreen = value => {
    sidebar.container.attributes['data-screen'].value = value;
    sidebar.mutateAttributes([{ target: sidebar.container }]);
};
// 跨 realm 的数组原型不同，用字符串比较避免 deepEqual 误判。
assert.equal(String(sidebar.observers[1].options.attributeFilter), 'data-screen',
    'screen observation must stay scoped to the player container attribute');
sidebarUI.rConCss();
assert.equal(sidebarMargin(), '650', 'sidebar spacing must use the page placeholder instead of the inset video');
assert.equal(sidebar.nodes.get('#qd-rCon').length, 1, 'sidebar layout must own a single stylesheet');
assert.match(sidebar.nodes.get('#qd-rCon')[0].textContent, /\.right-container #danmukuBox\{margin-top:0!important\}/,
    'wide-page spacing must cancel the native danmaku-list top gap inside the shifted sidebar');
changeScreen('mini');
assert.equal(sidebarMargin(), '650', 'entering mini mode must retain wide-page spacing');
placeholderHeight = 720;
sidebar.window.dispatchEvent(new Event('resize'));
assert.equal(sidebarMargin(), '720', 'resizing in mini mode must update spacing from the placeholder');
changeScreen('wide');
assert.equal(sidebarMargin(), '720', 'leaving mini mode must retain page spacing');
assert.deepEqual(positioning, [], 'mini transitions and mini resizing must not automatically scroll');
const preview = new sidebar.Element();
sidebar.mutateAttributes([{ target: preview }]);
assert.deepEqual(positioning, [], 'recommendation previews must not trigger player positioning');
assert.equal(sidebarMargin(), '720', 'recommendation previews must not change sidebar spacing');
changeScreen('normal');
assert.equal((sidebar.nodes.get('#qd-rCon') || []).length, 0, 'leaving wide mode must remove custom spacing entirely');
changeScreen('mini');
assert.equal((sidebar.nodes.get('#qd-rCon') || []).length, 0, 'normal-page mini mode must not add wide spacing');
changeScreen('normal');
assert.deepEqual(positioning, [], 'normal-page mini transitions must not automatically scroll');
changeScreen('wide');
assert.equal(sidebarMargin(), '720');
assert.deepEqual(positioning, ['player'], 'explicit wide-mode changes must still apply player positioning');
sidebar.modules.STORAGE.save('playerCheckbox', 'widescreenScroll2Top', 1);
changeScreen('normal');
changeScreen('wide');
assert.deepEqual(positioning, ['player', 'top'], 'explicit wide-mode changes must preserve return-to-top priority');

// 一次回调内连续切换多档：必须按最终状态处理，而不是按中途出现过的 mini 处理。
sidebar.container.attributes['data-screen'].value = 'normal';
sidebar.mutateAttributes([
    { target: sidebar.container },
    { target: sidebar.container },
    { target: sidebar.container },
]);
assert.equal((sidebar.nodes.get('#qd-rCon') || []).length, 0,
    'a batch ending outside wide mode must not keep wide spacing from an intermediate mini state');

// 小窗要沿用「离开小窗前」的宽屏状态：普通布局下进入小窗不应凭空获得偏移。
const miniState = run(true);
miniState.modules.UI.isBottomTitle = true;
const stateWrap = new miniState.Element();
stateWrap.ownerDocument = { defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '650px' }) } };
miniState.nodes.set('#playerWrap', [stateWrap]);
const stateHas = () => (miniState.nodes.get('#qd-rCon') || []).length;
const stateScreen = value => {
    miniState.container.attributes['data-screen'].value = value;
    miniState.mutateAttributes([{ target: miniState.container }]);
};
stateScreen('normal');
assert.equal(stateHas(), 0, 'normal layout must not carry sidebar spacing');
stateScreen('mini');
assert.equal(stateHas(), 0, 'entering mini from normal layout must not invent wide spacing');
stateScreen('wide');
assert.equal(stateHas(), 1, 'wide layout must add sidebar spacing');
stateScreen('mini');
assert.equal(stateHas(), 1, 'entering mini from wide layout must keep the spacing');
// 回到普通布局再进小窗：不能沿用更早那次宽屏留下的状态。
stateScreen('normal');
assert.equal(stateHas(), 0, 'returning to normal layout must drop sidebar spacing');
stateScreen('mini');
assert.equal(stateHas(), 0, 'entering mini after normal layout must not reuse stale wide state');

// 占位高度不可用时不能写入 margin-top:0，把右栏顶到播放器位置。
const zeroPage = run(true);
zeroPage.modules.UI.isBottomTitle = true;
const emptyWrap = new zeroPage.Element();
emptyWrap.ownerDocument = { defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '' }) } };
zeroPage.nodes.set('#playerWrap', [emptyWrap]);
zeroPage.modules.UI.rConCss();
assert.equal((zeroPage.nodes.get('#qd-rCon') || []).length, 0,
    'an unknown placeholder height must not collapse the sidebar to the top');

// 页面首次加载就处于小窗时，没有「进入前的宽屏布局」可继承。
const miniPage = run(true, 'mini');
miniPage.modules.UI.isBottomTitle = true;
miniPage.modules.UI.rConCss();
assert.equal((miniPage.nodes.get('#qd-rCon') || []).length, 0,
    'a page that loads in mini mode has no wide layout to preserve');

// 播放器容器被整体替换后会再次重建布局。
const rebuild = run(true);
rebuild.mutate();
const rebuildBaseline = rebuild.calls.resize;
const replacedContainer = new rebuild.Element();
replacedContainer.attributes = { 'data-screen': { value: 'wide' } };
rebuild.nodes.set('#bilibili-player .bpx-player-container', [replacedContainer]);
rebuild.nodes.set('.bpx-player-container', [replacedContainer]);
rebuild.mutate();
assert.equal(rebuild.calls.resize, rebuildBaseline + 1,
    'a replaced player container must rebuild the layout instead of keeping stale offsets');

// 设置被关闭时撤销「标题位于播放器下方」，无需刷新页面。
const titlePage = run(true);
titlePage.layout.bottomTitle.call(titlePage.modules.UI);
assert.equal((titlePage.nodes.get('#qd-bottomTitle') || []).length, 1, 'enabling the bottom title must add its stylesheet');
titlePage.modules.UI.resetBottomTitle();
assert.equal((titlePage.nodes.get('#qd-bottomTitle') || []).length, 0, 'disabling the bottom title must remove its stylesheet');
assert.equal(titlePage.modules.UI.isBottomTitle, false, 'disabling the bottom title must clear the applied flag');

const storagePage = run(true);
for (const value of [undefined, null, 0, 1, false, '']) {
    storagePage.modules.STORAGE.save('quickDo', 'mute', value);
    assert.equal(storagePage.storedValues.get('v1:quickDo:mute'), value, 'keep the existing storage key');
    assert.equal(storagePage.modules.STORAGE.get('quickDo', 'mute', 'm'), value == null ? 'm' : value,
        'only null and undefined must fall back to the default');
}
const cachedReads = storagePage.calls.reads;
assert.equal(storagePage.modules.STORAGE.get('quickDo', 'unbound', 'x'), 'x');
const afterFirstRead = storagePage.calls.reads;
assert.equal(afterFirstRead, cachedReads + 1, 'an unseen setting must be read once');
storagePage.modules.STORAGE.get('quickDo', 'unbound', 'x');
assert.equal(storagePage.calls.reads, afterFirstRead, 'repeated reads must be served from the cache');
storagePage.modules.STORAGE.save('quickDo', 'unbound', 1);
assert.equal(storagePage.modules.STORAGE.get('quickDo', 'unbound', 'x'), 1, 'saving must refresh the cached value');

// 按键热路径不应每次都穿透到 GM 存储。
const hotPage = run(true);
const press = keyCode => {
    const event = new Event('keydown', { cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: keyCode });
    hotPage.document.dispatchEvent(event);
};
// 预热一遍所有按键相关的设置，之后不应再有新的 GM 读取。
for (const keyCode of [90, 70, 77]) press(keyCode);
const warmedReads = hotPage.calls.reads;
for (const keyCode of [90, 70, 77, 90, 70, 77]) press(keyCode);
assert.equal(hotPage.calls.reads, warmedReads, 'shortcuts must not re-read GM storage after the settings are cached');

hotPage.modules.STORAGE.save('quickDo', 'mute', 'p');
hotPage.video.muted = false;
hotPage.nodes.set('input:focus, textarea:focus', [hotPage.input]);
press(80);
assert.equal(hotPage.video.paused, true, 'typing must not trigger playback');
hotPage.nodes.delete('input:focus, textarea:focus');
press(80);
assert.equal(hotPage.video.paused, false);
assert.equal(hotPage.video.muted, false, 'only the first matching shortcut should run');
hotPage.modules.STORAGE.save('quickDo', 'playAndPause', '');
press(80);
assert.equal(hotPage.video.muted, true, 'clearing a binding must immediately expose the next match');

hotPage.modules.UI.showHint = () => {};
hotPage.video.duration = 100;
press(50); // 2
press(188); // ,
press(53); // 5
press(190); // .
assert.equal(hotPage.video.currentTime, 50);
hotPage.video.dispatchEvent(new Event('timeupdate'));
assert.equal(hotPage.video.currentTime, 20, 'reaching the loop end must seek back to the start');
press(191); // /
press(57); // 9
hotPage.video.dispatchEvent(new Event('timeupdate'));
assert.equal(hotPage.video.currentTime, 90, 'clearing the loop must restore normal seeking');

const eventNodes = [new page.Element(), new page.Element()];
const events = [];
for (const [index, node] of eventNodes.entries()) {
    for (const type of ['mouseover', 'mouseout']) {
        node.addEventListener(type, event => {
            assert.equal(event.bubbles, true);
            assert.equal(event.cancelable, true);
            assert.equal(event.composed, false);
            event.preventDefault();
            assert.equal(event.defaultPrevented, true);
            events.push([index, event.type]);
        });
    }
}
const wrapped = page.modules.q(eventNodes);
assert.equal(wrapped.trigger('mouseover'), wrapped, 'event dispatch must remain chainable');
assert.equal(wrapped.trigger('mouseout', 1), wrapped, 'event dispatch must honor the node index');
const empty = page.modules.q('#missing');
assert.equal(empty.trigger('mouseover'), empty, 'empty selections must remain chainable');
assert.equal(wrapped.trigger('mouseout', 2), wrapped, 'missing node indexes must not dispatch');
assert.deepEqual(events, [[0, 'mouseover'], [1, 'mouseout']]);

const lifecycle = run(true);
const actions = [];
for (const [config, key] of [
    ['startCheckbox', 'lightOff'],
    ['playerCheckbox', 'lightOnWhenPause'],
    ['playerCheckbox', 'screenWhenPause'],
]) {
    lifecycle.modules.STORAGE.save(config, key, 1);
}
lifecycle.modules.CONTROLLER.light = status => actions.push(['light', status]);
lifecycle.modules.CONTROLLER.mode = mode => actions.push(['mode', mode]);
lifecycle.modules.CONTROLLER.jumpContent = () => actions.push(['jump']);
const currentVideo = new lifecycle.Element();
lifecycle.mount(currentVideo);
lifecycle.mutate();
lifecycle.mutate();
for (const type of ['playing', 'playing', 'pause', 'ended']) {
    currentVideo.dispatchEvent(new Event(type));
}
assert.equal(lifecycle.modules.H5_PLAYER.played, true);
assert.deepEqual(actions, [
    ['light', 0], ['light', 1], ['mode', 'normal'],
    ['light', 1], ['jump'], ['mode', 'normal'],
], 'replacement video must run each enabled action once and startup lighting only on first play');

const transformPage = run(true);
const transforms = [];
let computedTransform = 'none';
transformPage.video.style = { setProperty: (name, value) => transforms.push([name, value]) };
transformPage.video.ownerDocument = { defaultView: { getComputedStyle: () => ({
    getPropertyValue(name) {
        assert.equal(name, 'transform', 'read the standard transform property');
        return computedTransform;
    },
}) } };
transformPage.video.videoWidth = 1920;
transformPage.video.videoHeight = 1080;
transformPage.modules.CONTROLLER.rotateRight();
transformPage.modules.CONTROLLER.rotateLeft();
assert.deepEqual(transforms, [
    ['transform', 'rotate(90deg) scale(0.5625)'],
    ['transform', 'rotate(-90deg) scale(0.5625)'],
]);
for (const [matrix, degrees] of [
    ['none', 0],
    ['matrix(1, 0, 0, 1, 0, 0)', 0],
    ['matrix(0, 1, -1, 0, 0, 0)', 90],
    ['matrix(0, -1, 1, 0, 0, 0)', -90],
    ['matrix(-1, 0, 0, -1, 0, 0)', 180],
]) {
    computedTransform = matrix;
    assert.equal(transformPage.modules.UI.getRotationDeg(transformPage.modules.H5_PLAYER.h5Player), degrees);
}
computedTransform = 'matrix(0, 1, -1, 0, 0, 0)';
transformPage.modules.CONTROLLER.rotateRight();
assert.deepEqual(transforms.at(-1), ['transform', 'rotate(180deg) scale(1)']);
transformPage.modules.CONTROLLER.rotateLeft();
assert.deepEqual(transforms.at(-1), ['transform', 'rotate(0deg) scale(1)']);
const mirror = new transformPage.Element();
let mirrorClicks = 0;
mirror.click = () => {
    assert.deepEqual(transforms.at(-1), ['transform', ''], 'clear rotation before toggling the mirror');
    mirrorClicks++;
};
transformPage.nodes.set('.bpx-player-ctrl-setting-mirror input', [mirror]);
transformPage.modules.CONTROLLER.mirror();
assert.deepEqual(transforms.at(-1), ['transform', '']);
assert.equal(mirrorClicks, 1, 'mirror must clear rotation before toggling the native control');

testVideoQuality().then(() => {
    console.log('player initialization, layout, storage, event, quality and transform checks passed');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
