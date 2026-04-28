
export const DefaultResultsMaxNum = 15;

export enum SearchMode {
    Strict = 1,
    Fuzzy = 2,
    Smart = 3,
}

export enum ItemType {
    History = 1,
    Bookmark = 2,
    Tab = 3,
    Download = 4,
}

export const ItemTypes = [ItemType.Tab, ItemType.Bookmark, ItemType.History, ItemType.Download];

export const ItemType2TextMap = new Map<ItemType, string>([
    [ItemType.History, '历史'],
    [ItemType.Bookmark, '书签'],
    [ItemType.Tab, '标签'],
    [ItemType.Download, '下载'],
]);

export const Type2SymbolMap = new Map<ItemType, string>([
    [ItemType.History, '🕒'],
    [ItemType.Bookmark, '🔖'],
    [ItemType.Tab, '📑'],
    [ItemType.Download, '📥'],
]);

export const Type2ColorMap = new Map<ItemType, string>([
    [ItemType.History, '#3b82f6'],
    [ItemType.Bookmark, '#10b981'],
    [ItemType.Tab, '#f59e0b'],
    [ItemType.Download, '#8b5cf6'],
]);

export const ContentTabPrefix = 'Tab#';

export interface Item {
    type: ItemType;
    id: string;
    url: string;
    title: string;
    pinyin_title: string;
    initial_title: string;
    shuangpin_title: string;
    lastAccessed?: number;
    accessCount?: number;
}

export interface PinyinPart {
    origin: string;
    pinyin: string;
    initial: string;
    final: string;
    num: number;
    first: string;
    finalHead: string;
    finalBody: string;
    finalTail: string;
    isZh: boolean;
}

export const ExcludedURLs = [
    'chrome://newtab/',
    'chrome://blank/',
    'about:blank',
    'edge://newtab/',
    'edge://blank/',
];

export type MessageType = 
    | 'SEARCH' 
    | 'SEARCH_WITH_OPTIONS'
    | 'GET_STATS' 
    | 'RECORD_ACCESS'
    | 'GET_DUPLICATE_TABS'
    | 'CLOSE_DUPLICATE_TABS'
    | 'GET_TAB_GROUPS'
    | 'CLOSE_TABS'
    | 'GET_PREFERENCES'
    | 'UPDATE_PREFERENCES'
    | 'ADD_FILTER_RULE'
    | 'REMOVE_FILTER_RULE'
    | 'ADD_FAVORITE'
    | 'REMOVE_FAVORITE'
    | 'CLEAR_CACHE'
    | 'GET_RECENT_ITEMS'
    | 'GET_DIAGNOSTICS';

export type Message<T = any> = {
    type: MessageType;
    data?: T;
};

export type ResponseType = 'SUCCESS' | 'FAILED' | 'PENDING' | 'UNAUTHORIZED' | 'AUTHENTICATED';

export type Response<T = any> = {
    type: ResponseType;
    data?: T;
    error?: string;
};

export function gotoTab(id: number) {
    chrome.tabs.update(id, { active: true });
}

export function parseTabId(text: string): number {
    text = text.substring(ContentTabPrefix.length);
    const i = text.indexOf(' ');
    if (i < 0) return 0;
    try {
        const tabId = parseInt(text.substring(0, i));
        return tabId;
    } catch (error) { }
    return 0;
}

export function set_current_tab_url(url: string) {
    let queryOptions = { active: true, lastFocusedWindow: true };
    chrome.tabs.query(queryOptions).then(([tab]) => {
        if (!tab || !tab.id) return;
        chrome.tabs.update(tab.id, { url: url });
    });
}

export function openUrlInNewTab(url: string, active: boolean = true) {
    chrome.tabs.create({ url, active });
}

export function format_content(item: Item): string {
    if (item.type == ItemType.Tab) {
        return `${ContentTabPrefix}${item.id} ${item.title}`;
    }
    return mustString(item.url);
}

export function format_description(item: Item): string {
    let name = Type2SymbolMap.get(item.type);
    if (!name) name = '';
    return `${name} ${escape_xml(item.title)} - <url>${escape_xml(item.url)}</url>`;
}

export function escape_xml(unsafe: string): string {
    return unsafe.replace(/[<>&'"]/g, (c: string): string => {
        switch (c) {
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '&': return '&amp;';
            case '\'': return '&apos;';
            case '"': return '&quot;';
        }
        return c;
    });
}

function pad(n: number, width: number) {
    const z = '0';
    let s = n + '';
    return s.length >= width ? n : new Array(width - s.length + 1).join(z) + n;
}

export function log(message?: any, ...optionalParams: any[]) {
    const now = new Date();
    console.log(`${pad(now.getHours(), 2)}:${pad(now.getMinutes(), 2)}:${pad(now.getSeconds(), 2)}.${pad(now.getMilliseconds(), 3)}   ` + message, ...optionalParams);
}

export function mustString(s: string | undefined): string {
    if (!s) return '';
    return s;
}

export function isValidUrl(url: string): boolean {
    try {
        new URL(url);
        return true;
    } catch (e) {
        return false;
    }
}

export function extractDomain(url: string): string {
    try {
        const urlObj = new URL(url);
        return urlObj.hostname.replace('www.', '');
    } catch {
        return '';
    }
}

export function formatTime(timestamp: number): string {
    const now = Date.now();
    const diff = now - timestamp;

    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;

    const date = new Date(timestamp);
    return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatBytes(bytes: number, decimals: number = 2): string {
    if (bytes === 0) return '0 Bytes';

    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export function debounce<T extends (...args: any[]) => any>(
    func: T,
    wait: number
): (...args: Parameters<T>) => void {
    let timeout: number | null = null;
    return function (this: any, ...args: Parameters<T>) {
        if (timeout) clearTimeout(timeout);
        timeout = window.setTimeout(() => func.apply(this, args), wait);
    };
}

export function throttle<T extends (...args: any[]) => any>(
    func: T,
    limit: number
): (...args: Parameters<T>) => void {
    let inThrottle: boolean = false;
    return function (this: any, ...args: Parameters<T>) {
        if (!inThrottle) {
            func.apply(this, args);
            inThrottle = true;
            setTimeout(() => (inThrottle = false), limit);
        }
    };
}
