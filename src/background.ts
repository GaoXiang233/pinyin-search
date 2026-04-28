import {
    DefaultResultsMaxNum, ItemType, ContentTabPrefix,
    log, mustString, format_content, format_description, set_current_tab_url,   
    parseTabId, gotoTab, isValidUrl, SearchMode,
} from './common';
import { Item, Search } from './fuse';

log('service worker reloaded');

chrome.runtime.onInstalled.addListener((details) => {
    log('onInstalled:', details);
    chrome.storage.sync.set({
        limit: DefaultResultsMaxNum,
        search_mode: SearchMode.Strict,
    });
});

const oneYearAgo = new Date().getTime() - 365 * 24 * 3600 * 1000;

chrome.history.search(
    {
        text: '',
        startTime: oneYearAgo,
        maxResults: 100000,
    },
    (items) => {
        if (items && Array.isArray(items)) {
            items.forEach((item) => {
                Search.add_history(item);
            });
            log(`${items.length} history loaded`);
        }
    },
);

chrome.history.onVisited.addListener((item: chrome.history.HistoryItem) => {
    log('history.onVisited:', item);
    Search.add_history(item);
});

chrome.history.onVisitRemoved.addListener((item: chrome.history.RemovedResult) => {
    log('history.onVisitRemoved:', item);
    Search.remove_histories(item.urls);
});

function dfsBookmarkTree(nodes: chrome.bookmarks.BookmarkTreeNode[], fn: (node: chrome.bookmarks.BookmarkTreeNode) => void): void {
    nodes.forEach((node) => {
        if (node.url) {
            fn(node);
        }
        if (node.children) {
            dfsBookmarkTree(node.children, fn);
        }
    });
}

chrome.bookmarks.getTree((results: chrome.bookmarks.BookmarkTreeNode[]) => {
    let count = 0;
    dfsBookmarkTree(results, (node: chrome.bookmarks.BookmarkTreeNode) => {
        Search.add(ItemType.Bookmark, node.id, mustString(node.title), mustString(node.url));
        count++;
    });
    log(`${count} bookmarks loaded`);
});

chrome.bookmarks.onCreated.addListener((id: string, bookmark: chrome.bookmarks.BookmarkTreeNode) => {
    log('bookmarks.onCreated:', bookmark);
    if (bookmark.url) {
        Search.add(ItemType.Bookmark, id, mustString(bookmark.title), bookmark.url);
    }
});

chrome.bookmarks.onRemoved.addListener((id: string, removeInfo: chrome.bookmarks.BookmarkRemoveInfo) => {
    log('bookmarks.onRemoved:', id, removeInfo);
    Search.remove_bookmark(id);
});

chrome.bookmarks.onChanged.addListener((id: string, changeInfo: chrome.bookmarks.BookmarkChangeInfo) => {
    log('bookmarks.onChanged:', id, changeInfo);
    Search.update_bookmark(id, changeInfo);
});

chrome.tabs.query({}, (tabs: chrome.tabs.Tab[]) => {
    tabs.forEach((tab: chrome.tabs.Tab) => {
        Search.add(ItemType.Tab, String(tab.id), mustString(tab.title), mustString(tab.url));
    });
    log(`${tabs.length} tabs loaded`);
});

chrome.tabs.onCreated.addListener((tab: chrome.tabs.Tab) => {
    log('tabs.onCreated:', tab);
});

chrome.tabs.onRemoved.addListener((tabId: number, removeInfo: chrome.tabs.TabRemoveInfo) => {
    log('tabs.onRemoved:', tabId, removeInfo);
    Search.remove_tab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
    log('tabs.onUpdated:', tabId, changeInfo, tab);
    Search.update_tab(tab, changeInfo);
});

let firstMatchItem: Item | undefined;

chrome.omnibox.onInputStarted.addListener(() => {
    log('omnibox.onInputStarted');
});

chrome.omnibox.onInputChanged.addListener((text, suggest) => {
    log('omnibox.onInputChanged:', text);
    if (!text) {
        firstMatchItem = undefined;
        chrome.omnibox.setDefaultSuggestion({ description: '输入拼音，开始搜索历史记录、书签、标签页' });
        return;
    }

    chrome.storage.sync.get(['limit', 'search_mode']).then((result) => {
        const results = Search.search(text, result.limit || DefaultResultsMaxNum, result.search_mode || SearchMode.Strict);
        log('results:', results);

        const suggestions: chrome.omnibox.SuggestResult[] = [];
        for (let i = 0; i < results.length; i++) {
            const item = results[i].item;
            if (!item.title || !item.url) continue;

            if (i === 0) {
                firstMatchItem = item;
                chrome.omnibox.setDefaultSuggestion({ description: format_description(item) });
                log('default:', item);
            } else {
                suggestions.push({
                    content: format_content(item),
                    description: format_description(item),
                });
            }
        }
        log('suggestions:', suggestions);
        suggest(suggestions);
    });
});

chrome.omnibox.onInputEntered.addListener((text) => {
    log('omnibox.onInputEntered:', text);

    if (isValidUrl(text)) {
        set_current_tab_url(text);
        return;
    }

    if (text.startsWith(ContentTabPrefix)) {
        const tabId = parseTabId(text);
        if (tabId > 0) {
            gotoTab(tabId);
        }
        return;
    }

    chrome.storage.sync.get(['limit', 'search_mode']).then((result) => {
        const results = Search.search(text, result.limit || DefaultResultsMaxNum, result.search_mode || SearchMode.Strict);
        if (!results || results.length === 0) return;

        const first = results[0];
        const item = first.item;

        if (item.type === ItemType.History || item.type === ItemType.Bookmark) {
            set_current_tab_url(item.url);
            return;
        }

        gotoTab(parseInt(item.id));
    });
});

chrome.omnibox.onInputCancelled.addListener(() => {
    log('omnibox.onInputCancelled');
    firstMatchItem = undefined;
});

chrome.runtime.onMessage.addListener((message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {
    log('onMessage:', message, sender);
    console.log('[PinyinSearch] onMessage: type =', message?.type);

    if (!message || !message.type) {
        sendResponse({ type: 'FAILED', error: 'Invalid message' });
        return false;
    }

    switch (message.type) {
        case 'SEARCH':
        case 'SEARCH_WITH_OPTIONS': {
            const query = message.data?.query || '';
            const limit = message.data?.options?.limit || DefaultResultsMaxNum;
            const searchMode = message.data?.options?.searchMode || SearchMode.Strict;

            console.log('[PinyinSearch] SEARCH: query =', `"${query}"`, 'limit =', limit);

            if (!query.trim()) {
                sendResponse({ data: { results: [] } });
                return true;
            }

            const rawResults = Search.search(query, limit, searchMode);
            console.log('[PinyinSearch] SEARCH: raw results count =', rawResults.length);

            const results = rawResults.map((r) => ({
                item: r.item,
                score: r.score || 0,
                behaviorScore: 0,
                totalScore: r.score || 0,
                matchType: 'exact' as const,
            }));

            console.log('[PinyinSearch] SEARCH: returning', results.length, 'results');
            if (results.length > 0) {
                console.log('[PinyinSearch] SEARCH: first result =', JSON.stringify(results[0].item));
            }

            sendResponse({ data: { results } });
            return true;
        }

        case 'GET_STATS': {
            console.log('[PinyinSearch] GET_STATS');
            sendResponse({
                data: {
                    stats: {
                        totalItems: -1,
                        cacheStats: { size: 0, maxSize: 0, hits: 0, misses: 0 },
                        behaviorStats: { totalRecords: 0, favoriteUrls: 0, excludedDomains: 0 },
                    },
                },
            });
            return true;
        }

        case 'GET_RECENT_ITEMS': {
            console.log('[PinyinSearch] GET_RECENT_ITEMS');
            sendResponse({ data: { recent: [] } });
            return true;
        }

        case 'GET_DUPLICATE_TABS': {
            console.log('[PinyinSearch] GET_DUPLICATE_TABS');
            sendResponse({ data: { duplicates: [] } });
            return true;
        }

        case 'CLOSE_DUPLICATE_TABS': {
            console.log('[PinyinSearch] CLOSE_DUPLICATE_TABS');
            sendResponse({ data: { closedCount: 0 } });
            return true;
        }

        case 'GET_TAB_GROUPS': {
            console.log('[PinyinSearch] GET_TAB_GROUPS');
            sendResponse({ data: { groups: [] } });
            return true;
        }

        case 'GET_PREFERENCES': {
            console.log('[PinyinSearch] GET_PREFERENCES');
            sendResponse({ data: { preferences: {} } });
            return true;
        }

        case 'RECORD_ACCESS':
        case 'UPDATE_PREFERENCES':
        case 'ADD_FILTER_RULE':
        case 'REMOVE_FILTER_RULE':
        case 'ADD_FAVORITE':
        case 'REMOVE_FAVORITE':
        case 'CLEAR_CACHE':
        case 'CLOSE_TABS':
        case 'GET_DIAGNOSTICS': {
            console.log('[PinyinSearch]', message.type, '- returning SUCCESS (stub)');
            sendResponse({ type: 'SUCCESS' });
            return true;
        }

        default:
            console.log('[PinyinSearch] Unknown message type:', message.type);
            sendResponse({ type: 'FAILED', error: 'Unknown message type: ' + message.type });
            return false;
    }
});
