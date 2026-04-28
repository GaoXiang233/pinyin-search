
import {
    DefaultResultsMaxNum,
    ItemType,
    ContentTabPrefix,
    log,
    mustString,
    format_content,
    format_description,
    set_current_tab_url,
    parseTabId,
    gotoTab,
    isValidUrl,
    SearchMode,
    Message,
} from './common';
import { unifiedSearchManager, EnhancedSearchResult, SearchOptions } from './unifiedSearchManager';

let firstMatchItem: EnhancedSearchResult | undefined;

log('service worker reloaded');

chrome.runtime.onInstalled.addListener(async (details) => {
    log('onInstalled:', details);
    
    await chrome.storage.sync.set({
        limit: DefaultResultsMaxNum,
        search_mode: SearchMode.Smart,
        enable_fuzzy: true,
        enable_typo_correction: true,
        use_behavior_weight: true,
        apply_filters: true,
    });

    await unifiedSearchManager.init();
    await loadAllData();
});

chrome.runtime.onStartup.addListener(async () => {
    log('onStartup');
    await unifiedSearchManager.init();
    await loadAllData();
});

async function loadAllData(): Promise<void> {
    await Promise.all([
        loadHistory(),
        loadBookmarks(),
        loadTabs(),
        loadDownloads(),
    ]);
    log('All data loaded');
}

async function loadHistory(): Promise<void> {
    const oneYearAgo = Date.now() - 365 * 24 * 3600 * 1000;
    
    try {
        const items = await (chrome.history.search as any)({
            text: '',
            startTime: oneYearAgo,
            maxResults: 10000,
        }) as chrome.history.HistoryItem[];

        if (items && Array.isArray(items)) {
            for (const item of items) {
                if (!item.url || !item.title) continue;
                unifiedSearchManager.addItem(
                    ItemType.History,
                    item.id,
                    item.title,
                    item.url
                );
            }

            log(`${items.length} history items loaded`);
        }
    } catch (error) {
        log('Failed to load history:', error);
    }
}

async function loadBookmarks(): Promise<void> {
    try {
        const results = await chrome.bookmarks.getTree();
        let count = 0;

        function dfsBookmarkTree(nodes: chrome.bookmarks.BookmarkTreeNode[]): void {
            for (const node of nodes) {
                if (node.url) {
                    unifiedSearchManager.addItem(
                        ItemType.Bookmark,
                        node.id,
                        mustString(node.title),
                        mustString(node.url)
                    );
                    count++;
                }
                if (node.children) {
                    dfsBookmarkTree(node.children);
                }
            }
        }

        dfsBookmarkTree(results);
        log(`${count} bookmarks loaded`);
    } catch (error) {
        log('Failed to load bookmarks:', error);
    }
}

async function loadTabs(): Promise<void> {
    try {
        const tabs = await chrome.tabs.query({});
        const cacheManager = unifiedSearchManager.getCacheManager();

        for (const tab of tabs) {
            if (tab.id !== undefined && tab.title && tab.url) {
                unifiedSearchManager.addItem(
                    ItemType.Tab,
                    String(tab.id),
                    tab.title,
                    tab.url
                );
            }
        }

        await cacheManager.cacheAllTabs();
        log(`${tabs.length} tabs loaded`);
    } catch (error) {
        log('Failed to load tabs:', error);
    }
}

async function loadDownloads(): Promise<void> {
    try {
        const downloads = await (chrome.downloads.search as any)({
            limit: 1000,
        }) as chrome.downloads.DownloadItem[];

        if (downloads && Array.isArray(downloads)) {
            for (const download of downloads) {
                if (download.url && download.filename) {
                    unifiedSearchManager.addItem(
                        ItemType.Download,
                        download.id.toString(),
                        download.filename,
                        download.url
                    );
                }
            }

            log(`${downloads.length} downloads loaded`);
        }
    } catch (error) {
        log('Failed to load downloads:', error);
    }
}

chrome.history.onVisited.addListener((item: chrome.history.HistoryItem) => {
    log('history.onVisited:', item);
    if (item.url && item.title) {
        unifiedSearchManager.addItem(
            ItemType.History,
            item.id,
            item.title,
            item.url
        );
    }
});

chrome.history.onVisitRemoved.addListener((item: chrome.history.RemovedResult) => {
    log('history.onVisitRemoved:', item);
});

chrome.bookmarks.onCreated.addListener((id: string, bookmark: chrome.bookmarks.BookmarkTreeNode) => {
    log('bookmarks.onCreated:', bookmark);
    if (bookmark.url) {
        unifiedSearchManager.addItem(
            ItemType.Bookmark,
            id,
            mustString(bookmark.title),
            bookmark.url
        );
    }
});

chrome.bookmarks.onRemoved.addListener((id: string, removeInfo: chrome.bookmarks.BookmarkRemoveInfo) => {
    log('bookmarks.onRemoved:', id, removeInfo);
    unifiedSearchManager.removeItem(ItemType.Bookmark, id);
});

chrome.bookmarks.onChanged.addListener((id: string, changeInfo: chrome.bookmarks.BookmarkChangeInfo) => {
    log('bookmarks.onChanged:', id, changeInfo);
    if (changeInfo.url) {
        unifiedSearchManager.updateItem(
            ItemType.Bookmark,
            id,
            changeInfo.title,
            changeInfo.url
        );
    }
});

chrome.tabs.onCreated.addListener(async (tab: chrome.tabs.Tab) => {
    log('tabs.onCreated:', tab);
    if (tab.id !== undefined && tab.title && tab.url) {
        unifiedSearchManager.addItem(
            ItemType.Tab,
            String(tab.id),
            tab.title,
            tab.url
        );
    }
});

chrome.tabs.onRemoved.addListener((tabId: number, removeInfo: chrome.tabs.TabRemoveInfo) => {
    log('tabs.onRemoved:', tabId, removeInfo);
    unifiedSearchManager.removeItem(ItemType.Tab, String(tabId));
});

chrome.tabs.onUpdated.addListener(async (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
    log('tabs.onUpdated:', tabId, changeInfo, tab);
    
    if (changeInfo.status === 'complete' && tab.title && tab.url) {
        unifiedSearchManager.updateItem(
            ItemType.Tab,
            String(tabId),
            tab.title,
            tab.url
        );

        const cacheManager = unifiedSearchManager.getCacheManager();
        await cacheManager.cacheAllTabs();
    }
});

chrome.tabs.onActivated.addListener(async (activeInfo: chrome.tabs.TabActiveInfo) => {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.id !== undefined && tab.title && tab.url) {
            unifiedSearchManager.recordAccess(
                ItemType.Tab,
                String(tab.id),
                tab.url,
                tab.title
            );
        }
    } catch (error) {
        log('Failed to record tab activation:', error);
    }
});

chrome.downloads.onCreated.addListener((download: chrome.downloads.DownloadItem) => {
    log('downloads.onCreated:', download);
    if (download.url && download.filename) {
        unifiedSearchManager.addItem(
            ItemType.Download,
            download.id.toString(),
            download.filename,
            download.url
        );
    }
});

chrome.downloads.onChanged.addListener((delta: chrome.downloads.DownloadDelta) => {
    log('downloads.onChanged:', delta);
});

chrome.omnibox.onInputStarted.addListener(() => {
    log('omnibox.onInputStarted');
});

chrome.omnibox.onInputChanged.addListener((text, suggest) => {
    log('omnibox.onInputChanged:', text);
    
    if (!text) {
        firstMatchItem = undefined;
        chrome.omnibox.setDefaultSuggestion({
            description: '输入拼音，开始搜索历史记录、书签、标签页、下载记录'
        });
        return;
    }

    chrome.storage.sync.get(['limit', 'search_mode']).then(async (result) => {
        const searchOptions: SearchOptions = {
            limit: result.limit || DefaultResultsMaxNum,
            searchMode: result.search_mode || SearchMode.Smart,
        };

        const results = unifiedSearchManager.search(text, searchOptions);
        log('omnibox results:', results.length);

        if (results.length === 0) {
            firstMatchItem = undefined;
            chrome.omnibox.setDefaultSuggestion({
                description: '未找到匹配结果'
            });
            return;
        }

        const suggestions: chrome.omnibox.SuggestResult[] = [];

        for (let i = 0; i < results.length; i++) {
            const result = results[i];
            const item = result.item;

            if (!item.title || !item.url) continue;

            if (i === 0) {
                firstMatchItem = result;
                chrome.omnibox.setDefaultSuggestion({
                    description: format_description(item)
                });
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

chrome.omnibox.onInputEntered.addListener(async (text) => {
    log('omnibox.onInputEntered:', text);

    if (isValidUrl(text)) {
        set_current_tab_url(text);
        return;
    }

    if (text.startsWith(ContentTabPrefix)) {
        const tabId = parseTabId(text);
        if (tabId > 0) {
            gotoTab(tabId);
            
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab && tab.id !== undefined && tab.title && tab.url) {
                    unifiedSearchManager.recordAccess(
                        ItemType.Tab,
                        String(tab.id),
                        tab.url,
                        tab.title
                    );
                }
            } catch (error) {
                log('Failed to record access:', error);
            }
        }
        return;
    }

    chrome.storage.sync.get(['limit', 'search_mode']).then((result) => {
        const searchOptions: SearchOptions = {
            limit: result.limit || DefaultResultsMaxNum,
            searchMode: result.search_mode || SearchMode.Smart,
        };

        const results = unifiedSearchManager.search(text, searchOptions);
        if (!results || results.length === 0) return;

        const first = results[0];
        const item = first.item;

        if (item.type === ItemType.Tab) {
            gotoTab(parseInt(item.id));
        } else {
            set_current_tab_url(item.url);
        }

        unifiedSearchManager.recordAccess(
            item.type,
            item.id,
            item.url,
            item.title
        );
    });
});

chrome.omnibox.onInputCancelled.addListener(() => {
    log('omnibox.onInputCancelled');
    firstMatchItem = undefined;
});

chrome.commands.onCommand.addListener(async (command) => {
    log('commands.onCommand:', command);

    switch (command) {
        case 'close_duplicate_tabs':
            const closedCount = await unifiedSearchManager.closeDuplicateTabs();
            log(`Closed ${closedCount} duplicate tabs`);
            break;

        case 'search_bookmarks':
            try {
                if ((chrome.action as any).openPopup) {
                    (chrome.action as any).openPopup();
                }
            } catch (error) {
                log('openPopup not available:', error);
            }
            break;

        case 'search_history':
            try {
                if ((chrome.action as any).openPopup) {
                    (chrome.action as any).openPopup();
                }
            } catch (error) {
                log('openPopup not available:', error);
            }
            break;
    }
});

chrome.runtime.onMessage.addListener(
    (message: Message, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {
        log('onMessage:', message, sender);

        switch (message.type) {
            case 'SEARCH': {
                const query = message.data?.query || '';
                chrome.storage.sync.get(['limit', 'search_mode', 'use_behavior_weight', 'apply_filters']).then((result) => {
                    const searchOptions: SearchOptions = {
                        limit: result.limit || DefaultResultsMaxNum,
                        searchMode: result.search_mode || SearchMode.Smart,
                        useBehaviorWeight: result.use_behavior_weight !== false,
                        applyFilters: result.apply_filters !== false,
                    };

                    const results = unifiedSearchManager.search(query, searchOptions);
                    log('search results:', results.length);
                    sendResponse({ data: { results } });
                });
                return true;
            }

            case 'SEARCH_WITH_OPTIONS': {
                const { query, options } = message.data || {};
                const results = unifiedSearchManager.search(query || '', options || {});
                sendResponse({ data: { results } });
                return true;
            }

            case 'GET_STATS': {
                const stats = unifiedSearchManager.getStats();
                sendResponse({ data: { stats } });
                return true;
            }

            case 'RECORD_ACCESS': {
                const { type, id, url, title } = message.data || {};
                if (type !== undefined && id && url && title) {
                    unifiedSearchManager.recordAccess(type, id, url, title);
                    sendResponse({ type: 'SUCCESS' });
                } else {
                    sendResponse({ type: 'FAILED', error: 'Invalid parameters' });
                }
                return true;
            }

            case 'GET_DUPLICATE_TABS': {
                const duplicates = unifiedSearchManager.findDuplicateTabs();
                const duplicatesArray = Array.from(duplicates.entries()).map(([url, tabs]) => ({
                    url,
                    tabs,
                }));
                sendResponse({ data: { duplicates: duplicatesArray } });
                return true;
            }

            case 'CLOSE_DUPLICATE_TABS': {
                unifiedSearchManager.closeDuplicateTabs().then((count) => {
                    sendResponse({ data: { closedCount: count } });
                });
                return true;
            }

            case 'GET_TAB_GROUPS': {
                const groups = unifiedSearchManager.groupTabsByDomain();
                sendResponse({ data: { groups } });
                return true;
            }

            case 'CLOSE_TABS': {
                const tabIds = message.data?.tabIds || [];
                unifiedSearchManager.closeTabs(tabIds).then(() => {
                    sendResponse({ type: 'SUCCESS' });
                });
                return true;
            }

            case 'GET_PREFERENCES': {
                const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                const preferences = behaviorEngine.getPreferences();
                sendResponse({ data: { preferences } });
                return true;
            }

            case 'UPDATE_PREFERENCES': {
                const preferences = message.data?.preferences || {};
                const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                behaviorEngine.updatePreferences(preferences);
                sendResponse({ type: 'SUCCESS' });
                return true;
            }

            case 'ADD_FILTER_RULE': {
                const rule = message.data?.rule;
                if (rule) {
                    const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                    behaviorEngine.addFilterRule(rule);
                    sendResponse({ type: 'SUCCESS' });
                } else {
                    sendResponse({ type: 'FAILED', error: 'Invalid rule' });
                }
                return true;
            }

            case 'REMOVE_FILTER_RULE': {
                const ruleId = message.data?.ruleId;
                if (ruleId) {
                    const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                    behaviorEngine.removeFilterRule(ruleId);
                    sendResponse({ type: 'SUCCESS' });
                } else {
                    sendResponse({ type: 'FAILED', error: 'Invalid ruleId' });
                }
                return true;
            }

            case 'ADD_FAVORITE': {
                const url = message.data?.url;
                if (url) {
                    const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                    behaviorEngine.addFavoriteUrl(url);
                    sendResponse({ type: 'SUCCESS' });
                } else {
                    sendResponse({ type: 'FAILED', error: 'Invalid url' });
                }
                return true;
            }

            case 'REMOVE_FAVORITE': {
                const url = message.data?.url;
                if (url) {
                    const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                    behaviorEngine.removeFavoriteUrl(url);
                    sendResponse({ type: 'SUCCESS' });
                } else {
                    sendResponse({ type: 'FAILED', error: 'Invalid url' });
                }
                return true;
            }

            case 'CLEAR_CACHE': {
                const cacheManager = unifiedSearchManager.getCacheManager();
                cacheManager.clear();
                sendResponse({ type: 'SUCCESS' });
                return true;
            }

            case 'GET_RECENT_ITEMS': {
                const behaviorEngine = unifiedSearchManager.getBehaviorEngine();
                const recent = behaviorEngine.getTopRecords(10);
                sendResponse({ data: { recent } });
                return true;
            }

            default:
                sendResponse({ type: 'FAILED', error: 'Unknown message type' });
                return false;
        }
    }
);
