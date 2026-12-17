// ==UserScript==
// @name         bilibili H5播放器快捷操作
// @namespace    https://github.com/jeayu/bilibili-quickdo
// @version      1.0.6
// @description  快捷键设置,回车快速发弹幕,双击全屏,自动选择最高清画质、播放、全屏、关闭弹幕、自动转跳和自动关灯等
// @author       jeayu (original), nukewarrior (maintainer)
// @license      MIT
// @match        *://www.bilibili.com/video/av*
// @match        *://www.bilibili.com/video/bv*
// @match        *://www.bilibili.com/video/BV*
// @grant        GM_setValue
// @grant        GM_getValue
// ==/UserScript==

(function () {
    'use strict';

    function q(selector) {
        const nodes = typeof selector === 'string' ? Array.from(document.querySelectorAll(selector))
            : selector instanceof Node ? [selector] : selector instanceof NodeList ? Array.from(selector) : [];
        const first = nodes[0];
        return Object.assign(nodes, {
            attr: name => first?.attributes[name]?.value,
            hasClass: name => first?.className?.split?.(/\s+/).includes(name),
            getCss: name => first?.ownerDocument.defaultView.getComputedStyle(first, null).getPropertyValue(name),
            css(name, value) {
                first?.style.setProperty(name, value);
                return this;
            },
            offset() {
                if (!first) return { top: 0, left: 0 };
                const rect = first.getBoundingClientRect();
                return { top: rect.top + window.scrollY, left: rect.left + window.scrollX };
            },
            trigger(event, index = 0) {
                nodes[index]?.dispatchEvent(new Event(event, { bubbles: true, cancelable: true }));
                return this;
            },
        });
    }
    const click = selector => q(selector)[0]?.click();
    const append = (selector, html) => q(selector)[0]?.insertAdjacentHTML('beforeend', html);
    const SELECTOR = {
        h5Player: "#bilibili-player video",
        playerContainer: ".bpx-player-container",
        playerControl: ".bpx-player-control-wrap",
        senderBarArea: ".bpx-player-sending-area",
        control: name => `.bpx-player-ctrl-${name}`,
        dmInput: "input.bpx-player-dm-input",
        playerCurrentTime: ".bpx-player-ctrl-time-current",
        mirror: ".bpx-player-ctrl-setting-mirror input",
        lightOff: ".bpx-player-ctrl-setting-lightoff input",
        jumpContent: ".bpx-player-electric-jump",
        dmSwitch: ".bpx-player-dm-switch input",
        videoQuality: ".bpx-player-ctrl-quality-menu-item",
        vipVideoQuality: ".bpx-player-ctrl-quality-badge-bigvip",
        loginVideoQuality: ".bpx-player-ctrl-quality-badge-needlogin",
        moreDescribe: "#v_desc .toggle-btn",
        playerVideoArea: ".bpx-player-video-area",
    };
    const [ON, OFF] = [1, 0];
    const [FULLSCREEN, WEBFULLSCREEN, WIDESCREEN, DEFAULT, MINI] = ["full", "web", "wide", "normal", "mini"];
    const KEY_BOARD = {
        keyCode: {
            enter: 13, esc: 27, space: 32, left: 37, up: 38, right: 39, down: 40,
            '=': 187, '-': 189, '[': 219, ']': 221, '\\': 220, ';': 186, "'": 222,
            ',': 188, '.': 190, '/': 191, '`': 192,
        },
        getKeyCode(key) {
            return /^[a-z0-9]$/.test(key) ? String(key).toUpperCase().charCodeAt(0) : this.keyCode[key];
        },
        isGlobalHotKey(code) {
            return ['left', 'up', 'right', 'down', 'space'].find(key => this.keyCode[key] === code);
        },
        defaultShortCut: {
            f: [ON, '屏蔽f键', 'f'],
            leftSquareBracket: [ON, '屏蔽[键', '['],
            rightSquareBracket: [ON, '屏蔽]键', ']'],
            enter: [OFF, '屏蔽回车键', 'enter'],
            up: [OFF, '屏蔽↑键', 'up'],
            down: [OFF, '屏蔽↓键', 'down'],
            right: [OFF, '屏蔽←键', 'left'], left: [OFF, '屏蔽→键', 'right'],
            space: [OFF, '屏蔽空格键播放/暂停', 'space'],
            q: [ON, '屏蔽q键-点赞', 'q'], w: [ON, '屏蔽w键-投币', 'w'],
            e: [ON, '屏蔽e键-收藏', 'e'], r: [ON, '屏蔽r键-长按三连', 'r'],
            d: [ON, '屏蔽d键-关闭弹幕', 'd'], m: [ON, '屏蔽m键-静音', 'm'],
        },
        checkDefaultShortCut(code) {
            return Object.entries(this.defaultShortCut).some(([key, [status, , bindKey]]) =>
                this.getKeyCode(bindKey) === code && STORAGE.get('defaultShortCut', key, status) == ON);
        },
    };
    const H5_PLAYER = {
        get video() { return this.h5Player[0]; },
        offsetTop() { return q('#bilibili-player').offset().top; },
        seek(time) {
            if (time > -1 && time <= this.video.duration) this.video.currentTime = time;
        },
        speed(delta) {
            const rate = this.video.playbackRate + delta;
            this.video.playbackRate = delta < 0 ? Math.max(rate, 0.25) : delta > 0 ? Math.min(rate, 4) : 1;
            UI.showHint('速度: ' + this.video.playbackRate + 'x');
        },
        volume(delta) {
            this.video.volume = Math.max(0, Math.min(1, this.video.volume + delta));
            UI.showHint(Math.ceil(this.video.volume * 100) + '%', false);
        },
    };
    const UI = {
        addStyle(css, id) {
            this.removeStyle('#' + id);
            append('head', `<style id=${id} type="text/css">${css}</style>`);
        },
        removeStyle(id) { q(id).forEach(node => node.parentNode.removeChild(node)); },
        showHint(info, hideVolumeIcon=true) {
            clearTimeout(this.hintTimer);
            q('div.bpx-player-volume-hint').length || this.initShowHint();
            q('div.bpx-player-volume-hint').css('opacity', 1).css('display', '');
            q('span.bpx-player-volume-hint-icon').css('display', hideVolumeIcon ? 'none' : '');
            q('span.bpx-player-volume-hint-text')[0].innerHTML = info;
            this.hintTimer = setTimeout(() => {
                q('div.bpx-player-volume-hint').css('opacity', 0).css('display', 'none');
                q('span.bpx-player-volume-hint-icon').css('display', '');
            }, 1E3);
        },
        initShowHint() {
            const icon = (name, style = '') => `<span class="bpx-common-svg-icon" ${style}>
                <svg viewBox="0 0 22 22"><use xlink:href="#bpx-svg-sprite-${name}"></use></svg></span>`;
            append(SELECTOR.playerVideoArea, `
                <div class="bpx-player-volume-hint" style="opacity: 0; display: none;">
                    <span class="bpx-player-volume-hint-icon">
                        ${icon('volume')}${icon('volume-off', 'style="display: none;"')}
                    </span>
                    <span class="bpx-player-volume-hint-text"></span>
                </div>`);
        },
        hideSenderBar() {
            this.addStyle(`${SELECTOR.senderBarArea}{opacity: 0!important;display: none!important}`, 'qd-hideSenderBar');
        },
        showSenderBar() {
            q(SELECTOR.senderBarArea).css('opacity', 1).css('display', '');
            this.removeStyle('#qd-hideSenderBar');
        },
        h5PlayerRotate(flag) {
            const { video, h5Player } = H5_PLAYER;
            const deg = this.getRotationDeg(h5Player) + 90 * flag;
            const scale = deg === 0 || deg === 180 * flag ? 1 : video.videoHeight / video.videoWidth;
            h5Player.css('transform', `rotate(${deg}deg) scale(${scale})`);
        },
        getRotationDeg(e) {
            const matrix = e.getCss('transform')?.match(/matrix\((.*)\)/);
            if (!matrix) return 0;
            const [x, y] = matrix[1].split(',');
            return Math.trunc(Math.atan2(y, x) * 180 / Math.PI) || 0;
        },
        isWide() {
            return q(SELECTOR.playerContainer).attr('data-screen') == WIDESCREEN || q(SELECTOR.control('wide')).hasClass('bpx-state-entered');
        },
        ultraWidescreenCss() {
            this.removeStyle('#qd-ultraWidescreen');
            const left = q('#bilibili-player ').offset().left;
            this.addStyle(`.bpx-player-container[data-screen=wide] {
                width:${document.body.clientWidth}px!important;margin-left:-${left}px!important;z-index:1000!important;
            }`, 'qd-ultraWidescreen');
        },
        rConCss() {
            const isMini = q('#bilibili-player .bpx-player-container').attr('data-screen') == MINI;
            // 小窗沿用进入前的页面布局，保持右栏偏移；其它模式按当前真实布局判断。
            const isWide = isMini ? q('#qd-rCon').length > 0 : this.isWide();
            this.removeStyle('#qd-rCon');
            if (!this.isBottomTitle || !isWide) return;
            const top = parseFloat(q('#playerWrap').getCss('height'));
            // 占位高度不可用时不写入 margin-top:0!important，避免把右栏顶到播放器位置。
            if (!top) return;
            this.addStyle(`.r-con,.right-container{margin-top:${top}px!important}
                .right-container #danmukuBox{margin-top:0!important}`, 'qd-rCon');
        },
        bottomTitle() {
            if (this.isBottomTitle) return;
            // 保留页面管理的 DOM 顺序，避免干扰原生组件更新。
            this.addStyle(`
                .left-container:has(> #playerWrap):has(> #viewbox_report),
                .l-con:has(> #playerWrap):has(> #viewbox_report) {display:flex;flex-direction:column;}
                #playerWrap {order:-1;}
                #viewbox_report {height:auto!important;}`, 'qd-bottomTitle');
            this.isBottomTitle = true;
        },
        resetBottomTitle() {
            // 设置被关闭时撤销布局，无需刷新页面。
            if (!this.isBottomTitle) return;
            this.removeStyle('#qd-bottomTitle');
            this.removeStyle('#qd-rCon');
            this.isBottomTitle = false;
        },
    };
    const REPEAT_CONTROLLER = {
        mark(point, label) {
            this[point] = H5_PLAYER.video.currentTime;
            UI.showHint(label + ' ' + (q(SELECTOR.playerCurrentTime)[0]?.textContent || ''));
        },
        reset() {
            this.end = this.start = undefined;
            UI.showHint('清除循环点');
        },
        update() {
            if (this.start && this.end && this.end <= H5_PLAYER.video.currentTime) H5_PLAYER.seek(this.start);
        },
    };
    const CONTROLLER = {
        // 每项为 [默认值, 文案, 动作]，重复绑定时按面板顺序执行第一项。
        quickDo: {
            settingPanel: ['`', '设置面板', () => SETTING_PANEL.switch()],
            fullscreen: ['f', '全屏', () => click(SELECTOR.control('full'))],
            webFullscreen: ['w', '网页全屏', () => click(SELECTOR.control('web'))],
            widescreen: ['q', '宽屏', () => click(SELECTOR.control('wide'))],
            subSpeed: ['[', '减少速度', () => H5_PLAYER.speed(-0.25)],
            addSpeed: [']', '增加速度', () => H5_PLAYER.speed(0.25)],
            resetSpeed: ['\\', '重置速度', () => H5_PLAYER.speed(0)],
            danmu: ['d', '弹幕', () => click(SELECTOR.dmSwitch)],
            playAndPause: ['p', '暂停播放', video => video.paused ? video.play() : video.pause()],
            prevPart: ['k', '上一P', () => click(SELECTOR.control('prev'))],
            nextPart: ['l', '下一P', () => click(SELECTOR.control('next'))],
            showDanmuInput: ['enter', '发弹幕', () => CONTROLLER.danmuInput(true)],
            mirror: ['j', '镜像', () => CONTROLLER.mirror()],
            danmuTop: ['t', '顶部弹幕', () => CONTROLLER.danmuType('Top')],
            danmuBottom: ['b', '底部弹幕', () => CONTROLLER.danmuType('Bottom')],
            danmuScroll: ['s', '滚动弹幕', () => CONTROLLER.danmuType('Scroll')],
            danmuSpecial: ['', '高级弹幕', () => CONTROLLER.danmuType('Special')],
            danmuColor: ['c', '彩色弹幕', () => CONTROLLER.danmuType('Color')],
            rotateRight: ['o', '向右旋转', () => CONTROLLER.rotateRight()],
            rotateLeft: ['i', '向左旋转', () => CONTROLLER.rotateLeft()],
            lightOff: ['y', '灯', () => click(SELECTOR.lightOff)],
            mute: ['m', '静音', video => video.muted = !video.muted],
            scroll2Top: [';', '回到顶部', () => CONTROLLER.scroll2Top()],
            jumpContent: ['g', '跳过鸣谢', () => CONTROLLER.jumpContent()],
            playerSetOnTop: ["'", '播放器置顶', () => CONTROLLER.playerSetOnTop()],
            setRepeatStart: [',', '循环起点', () => REPEAT_CONTROLLER.mark('start', '起点')],
            setRepeatEnd: ['.', '循环终点', () => REPEAT_CONTROLLER.mark('end', '终点')],
            resetRepeat: ['/', '清除循环点', () => REPEAT_CONTROLLER.reset()],
            subVolume: ['', '减少音量', () => H5_PLAYER.volume(-0.01)],
            addVolume: ['', '增加音量', () => H5_PLAYER.volume(0.01)],
            subProgress: ['', '快退', video => video.currentTime--],
            addProgress: ['', '快进', video => video.currentTime++],
        },
        keyHandler(e) {
            const { keyCode, ctrlKey, shiftKey, altKey, metaKey } = e;
            if (ctrlKey || shiftKey || altKey || metaKey || q('input:focus, textarea:focus').length) return;
            if (KEY_BOARD.checkDefaultShortCut(keyCode)) e.stopPropagation();
            if (STORAGE.get('controllerConfig', 'globalHotKey', OFF) === ON && KEY_BOARD.isGlobalHotKey(keyCode)) {
                click(SELECTOR.playerControl);
                e.preventDefault();
            }
            for (const [key, [value, , run]] of Object.entries(CONTROLLER.quickDo)) {
                if (KEY_BOARD.getKeyCode(STORAGE.get('quickDo', key, value)) !== keyCode) continue;
                run(H5_PLAYER.video);
                return;
            }
            if (keyCode >= 48 && keyCode <= 57) H5_PLAYER.seek(H5_PLAYER.video.duration / 10 * (keyCode - 48));
        },
        dmInputKeydown(e) {
            if (e.keyCode === KEY_BOARD.keyCode.enter) CONTROLLER.hideDanmuInput();
        },
        hideDanmuInput() { this.danmuInput(false); },
        danmuInput(show) {
            show ? UI.showSenderBar() : UI.hideSenderBar();
            const input = q(SELECTOR.dmInput);
            if (!input.length || (show && q(SELECTOR.dmInput + ':focus').length)) return;
            input.trigger(show ? 'mouseover' : 'mouseout');
            setTimeout(() => {
                if (show) {
                    input[0].select();
                    input[0].click();
                } else {
                    input[0].blur();
                    click(SELECTOR.playerControl);
                }
            }, 100);
        },
        mode(mode) {
            const container = q(SELECTOR.playerContainer);
            const current = container.attr('data-screen');
            if (mode === current) return;
            if (mode === MINI || (mode === DEFAULT && current === MINI)) return container[0].setAttribute('data-screen', mode);
            const button = mode === DEFAULT ? current : mode;
            if ([FULLSCREEN, WEBFULLSCREEN, WIDESCREEN].includes(button)) click(SELECTOR.control(button));
        },
        mirror() {
            H5_PLAYER.h5Player.css('transform', '');
            click(SELECTOR.mirror);
        },
        danmuType(type) {
            const selector = `.bpx-player-block-type${type}`;
            click(selector);
            const text = q(`${selector} .bpx-player-block-filter-label`)[0]?.textContent || '';
            UI.showHint((q(`${selector}.bpx-player-active`).length ? '开启' : '关闭') + text);
        },
        rotateRight() { UI.h5PlayerRotate(1); },
        rotateLeft() { UI.h5PlayerRotate(-1); },
        light(status) {
            const light = q(SELECTOR.lightOff)[0];
            if (light?.checked === (status === ON)) light.click();
        },
        scroll2Top() { window.scrollTo(0, 0); },
        jumpContent() { click(SELECTOR.jumpContent); },
        playerSetOnTop() {
            const mode = q(SELECTOR.playerContainer).attr('data-screen');
            if (mode == FULLSCREEN || mode == WEBFULLSCREEN) return;
            const header = q('.bili-header__bar');
            if (!header.length || header.getCss('display') == 'none' || header.getCss('visibility') == 'hidden') return;
            const height = header[0].getBoundingClientRect().height;
            if (!height) return;
            const top = ['fixed', 'sticky'].includes(header.getCss('position')) ? H5_PLAYER.offsetTop() - height : 0;
            window.scrollTo(0, Math.max(0, top));
        },
    };
    const AUTOMATON = {
        playerCheckbox: { options: {
            hideSenderBar: [OFF, '隐藏弹幕栏'],
            widescreenScroll2Top: [OFF, '宽屏时回到顶部'],
            widescreenPlayerSetOnTop: [ON, '宽屏时播放器置顶部'],
            lightOffWhenPlaying: [OFF, '播放时自动关灯'],
            lightOnWhenPause: [OFF, '暂停时自动开灯'],
            screenWhenPause: [OFF, '暂停还原屏幕'],
            ultraWidescreen: [ON, '超宽屏'],
            bottomTitle: [ON, '标题位于播放器下方'],
        } },
        startCheckbox: { options: {
            lightOff: [OFF, '自动关灯'],
            webFullscreen: [OFF, '自动网页全屏'],
            widescreen: [ON, '自动宽屏'],
            highQuality: [ON, '自动最高画质'],
            vipHighQualityNot4K: [OFF, '自动最高画质不选择4K'],
            moreDescribe: [ON, '自动展开视频简介'],
        } },
        endCheckbox: { options: {
            lightOn: [ON, '播放结束自动开灯'],
            exitScreen: [ON, '播放结束还原屏幕'],
            exit2WideScreen: [OFF, '播放结束还原宽屏'],
            autoJumpContent: [ON, '跳过充电鸣谢'],
        } },
        enabled(group, key) {
            return STORAGE.get(group, key, this[group].options[key][0]) === ON;
        },
        checkPlayingSetting(key) { return this.enabled('startCheckbox', key); },
        checkPlayerSetting(key) { return this.enabled('playerCheckbox', key); },
        trigger(mutation, target) {
            const addedNode = mutation.addedNodes[0];
            if (!addedNode || addedNode.nodeType !== Node.ELEMENT_NODE) return;
            if (target.hasClass('bpx-player-control-bottom-right')) {
                const added = q(addedNode);
                if (added.hasClass('bpx-player-ctrl-quality')) this.videoQuality();
                else if (mutation.addedNodes.length === 1 && added.hasClass('bpx-player-ctrl-full')) this.playStartMode();
            } else if (target.hasClass('bpx-player-state-buff-icon')) UI.rConCss();
        },
        adjustUI() {
            this.checkPlayerSetting('ultraWidescreen') && UI.ultraWidescreenCss();
            if (UI.isWide()) {
                if (this.checkPlayerSetting('widescreenScroll2Top')) CONTROLLER.scroll2Top();
                else if (this.checkPlayerSetting('widescreenPlayerSetOnTop')) CONTROLLER.playerSetOnTop();
            }
            UI.rConCss();
        },
        init() {
            const video = H5_PLAYER.video;
            H5_PLAYER.played = false;
            const loadedData = () => {
                H5_PLAYER.played = false;
                this.checkPlayerSetting('hideSenderBar') && UI.hideSenderBar();
                // 设置可能在页面运行期间被改动，这里按当前值应用或撤销。
                this.checkPlayerSetting('bottomTitle') ? UI.bottomTitle() : UI.resetBottomTitle();
                this.checkPlayingSetting('moreDescribe') && this.moreDescribe();
                this.playStartMode();
                this.videoQuality();
            };
            video.addEventListener('loadeddata', loadedData);
            video.addEventListener('timeupdate', () => REPEAT_CONTROLLER.update());
            video.addEventListener('playing', () => {
                if (!H5_PLAYER.played && this.checkPlayingSetting('lightOff')) CONTROLLER.light(OFF);
                this.checkPlayerSetting('lightOffWhenPlaying') && CONTROLLER.light(OFF);
                H5_PLAYER.played = true;
            });
            video.addEventListener('pause', () => {
                this.checkPlayerSetting('lightOnWhenPause') && CONTROLLER.light(ON);
                this.checkPlayerSetting('screenWhenPause') && CONTROLLER.mode(DEFAULT);
            });
            video.addEventListener('ended', () => {
                this.enabled('endCheckbox', 'lightOn') && CONTROLLER.light(ON);
                this.enabled('endCheckbox', 'autoJumpContent') && CONTROLLER.jumpContent();
                if (this.enabled('endCheckbox', 'exitScreen')) CONTROLLER.mode(DEFAULT);
                else if (this.enabled('endCheckbox', 'exit2WideScreen')) CONTROLLER.mode(WIDESCREEN);
            });
            if (video.readyState >= 2) loadedData();
        },
        playStartMode() {
            if (this.checkPlayingSetting('webFullscreen')) CONTROLLER.mode(WEBFULLSCREEN);
            else if (this.checkPlayingSetting('widescreen')) CONTROLLER.mode(WIDESCREEN);
        },
        async videoQuality() {
            if (!this.checkPlayingSetting('highQuality')) return;
            let isVip = false;
            if (q(SELECTOR.videoQuality).some(e => e.querySelectorAll(SELECTOR.vipVideoQuality).length)) {
                // 会员角标对大会员也显示，按本页会话的账号状态判断权限。
                this.vipStatus ??= fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' })
                    .then(response => {
                        if (!response.ok) throw new Error(`HTTP ${response.status}`);
                        return response.json();
                    })
                    .then(({ code, data }) => {
                        if (code === -101) return false;
                        if (code !== 0 || typeof data?.isLogin !== 'boolean' ||
                            (data.isLogin && typeof data.vipStatus !== 'number')) {
                            throw new Error('Invalid account status');
                        }
                        return data.isLogin && data.vipStatus === 1;
                    })
                    .catch(() => {
                        console.warn('bilibili-quickdo: 无法获取会员状态，保留当前画质，请刷新页面重试');
                        return null;
                    });
                isVip = await this.vipStatus;
                if (isVip === null) return;
            }
            // 请求期间设置或视频可能变化，使用当前菜单重新选择。
            if (!this.checkPlayingSetting('highQuality')) return;
            const not4K = this.checkPlayingSetting('vipHighQualityNot4K');
            const item = q(SELECTOR.videoQuality).find(e =>
                q(e).attr('data-value') !== '0' &&
                !e.querySelectorAll(SELECTOR.loginVideoQuality).length &&
                (!e.querySelectorAll(SELECTOR.vipVideoQuality).length || isVip) &&
                !e.disabled && q(e).attr('aria-disabled') !== 'true' &&
                (!not4K || !e.textContent.includes('4K')));
            if (item && !q(item).hasClass('bpx-state-active')) item.click();
        },
        moreDescribe() { click(SELECTOR.moreDescribe); },
    };
    const STORAGE = {
        // 缓存跨沙箱同步读取，保存时同步更新。
        cache: new Map(),
        get(group, key, fallback) {
            const id = `v1:${group}:${key}`;
            if (!this.cache.has(id)) this.cache.set(id, GM_getValue(id));
            return this.cache.get(id) ?? fallback;
        },
        save(group, key, value) {
            const id = `v1:${group}:${key}`;
            this.cache.set(id, value);
            GM_setValue(id, value);
        },
    };
    const SETTING_PANEL = {
        newSettingPanel() {
            append(SELECTOR.playerVideoArea, `<div id='qd-setting-panel' style="height: 500px;width: 800px;color: #fff;border-radius: 4px;position: absolute;text-align: center;z-index: 80;-webkit-font-smoothing: antialiased;background-color: rgba(33,33,33,.9);left: 50%;top: 50%;-webkit-transform: translate(-50%,-50%);transform: translate(-50%,-50%);">
                <div style="font-size: 16px;text-align: center;line-height: 40px;border-bottom: 1px solid hsla(0,0%,100%,.1);">
                    bilibili H5播放器快捷操作设置 <span id='qd-setting-panel-close' style="float: right;margin-right: 10px;"> X </span>
                </div>
                <div id='qd-setting-panel-area' class="bpx-player-hotkey-panel-area" style="touch-action: pan-x; user-select: none; -webkit-user-drag: none; -webkit-tap-highlight-color: rgba(0, 0, 0, 0);min-height: 430px;padding-left: 35px;">
                    <div class="bpx-player-hotkey-panel-content" style="transition-timing-function: cubic-bezier(0.165, 0.84, 0.44, 1); transition-duration: 0ms; transform: translate(0px, 0px) scale(1) translateZ(0px);"></div>
                </div>
            </div>`);
            this.settingPanel = q('#qd-setting-panel').css('display', 'none');
            q('#qd-setting-panel-close')[0].addEventListener('click', () => this.settingPanel.css('display', 'none'));
            const groups = {
                playerCheckbox: AUTOMATON.playerCheckbox.options,
                startCheckbox: AUTOMATON.startCheckbox.options,
                endCheckbox: AUTOMATON.endCheckbox.options,
                quickDo: CONTROLLER.quickDo,
                controllerConfig: { globalHotKey: [OFF, '快捷键设置全局'] },
                defaultShortCut: KEY_BOARD.defaultShortCut,
            };
            for (const [group, options] of Object.entries(groups)) {
                for (const [key, [value, text]] of Object.entries(options)) this.addItem(group, key, text, value);
            }
        },
        addItem(group, key, text, fallback) {
            const shortcut = group === 'quickDo';
            const id = `${group}-${key}-${shortcut ? 'input' : 'box'}`;
            const attrs = shortcut ? 'type="text" style="width: 35px;height: 12px;color: black;text-align: center;"' : 'type="checkbox"';
            append('#qd-setting-panel-area', `<div style="min-width: 185px;float: left;height: 24px;line-height: 24px;text-align: left;">
                <span><input id="${id}" ${attrs}></span> <span>${text}</span></div>`);
            const input = q('#' + id)[0];
            const value = STORAGE.get(group, key, fallback);
            if (!shortcut) {
                input.checked = value == ON;
                input.addEventListener('click', () => STORAGE.save(group, key, input.checked ? ON : OFF));
                return;
            }
            input.value = value;
            input.addEventListener('keydown', e => {
                const globalKey = KEY_BOARD.isGlobalHotKey(e.keyCode);
                const name = globalKey || e.key.toLowerCase();
                const letter = e.keyCode >= 65 && e.keyCode <= 90;
                if ((globalKey || letter || "[]\\;',./-=".includes(name) || e.keyCode === 13) && KEY_BOARD.getKeyCode(name)) {
                    input.value = name;
                }
                if (e.keyCode !== 8 && e.keyCode !== 46) e.preventDefault();
            });
            input.addEventListener('keyup', () => STORAGE.save(group, key, input.value));
            input.addEventListener('click', e => {
                input.select();
                e.preventDefault();
            });
        },
        switch() {
            this.settingPanel.css('display', this.settingPanel.getCss('display') === 'none' ? '' : 'none');
        },
    };
    function initPlayer() {
        const player = q(SELECTOR.h5Player);
        if (!player.length || !q(SELECTOR.playerControl).length || !q(SELECTOR.playerVideoArea).length) return false;
        const changed = H5_PLAYER.h5Player?.[0] !== player[0];
        if (!H5_PLAYER.h5Player) document.addEventListener('keydown', CONTROLLER.keyHandler, true);
        if (changed) H5_PLAYER.h5Player = player;
        if (!SETTING_PANEL.settingPanel?.[0].isConnected) SETTING_PANEL.newSettingPanel();
        if (changed) AUTOMATON.init();
        q(SELECTOR.dmInput)[0]?.addEventListener('keydown', CONTROLLER.dmInputKeydown);
        return true;
    }
    let lastScreen, screenContainer;
    const currentContainer = () => q('#bilibili-player .bpx-player-container')[0];
    new MutationObserver((mutations, observer) => {
        if (!initPlayer()) return;
        for (const mutation of mutations) AUTOMATON.trigger(mutation, q(mutation.target));
        // 容器整体替换不会触发属性观察器，首次挂载由初始化流程处理。
        const container = currentContainer();
        if (container && container !== screenContainer) {
            const replaced = !!screenContainer;
            screenContainer = container;
            lastScreen = q(container).attr('data-screen');
            if (replaced) AUTOMATON.adjustUI();
        }
        if (mutations.some(m => m.target.id === 'biliMainHeader')) AUTOMATON.adjustUI();
    }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(mutations => {
        if (!H5_PLAYER.h5Player) return;
        const container = currentContainer();
        if (!container || !mutations.some(m => m.target === container)) return;
        // 一批变更只比较最终模式，进出小窗时保留页面布局。
        const wasMini = lastScreen === MINI;
        lastScreen = q(container).attr('data-screen');
        if (lastScreen === MINI || wasMini) UI.rConCss();
        else AUTOMATON.adjustUI();
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-screen'] });
    window.addEventListener('resize', () => H5_PLAYER.h5Player && AUTOMATON.adjustUI());
    // 将旧会员开关合并一次，之后只由 highQuality 控制，保留其它设置键。
    if (STORAGE.get('startCheckbox', 'vipHighQuality', OFF) === ON) {
        STORAGE.save('startCheckbox', 'highQuality', ON);
        STORAGE.save('startCheckbox', 'vipHighQuality', OFF);
    }
    initPlayer();
})();
