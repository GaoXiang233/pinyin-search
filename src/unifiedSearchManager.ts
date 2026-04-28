
import {
    ItemType,
    Item,
    SearchMode,
    DefaultResultsMaxNum,
    log,
    mustString,
    ExcludedURLs,
    PinyinPart,
} from './common';
import { SearchEngine, SearchResult } from './searchEngine';
import { PinyinEngine, PinyinVariants } from './pinyinEngine';
import { BehaviorEngine, BehaviorRecord } from './behaviorEngine';
import { CacheManager, CacheStats } from './cacheManager';

interface SearchItem {
    type: ItemType;
    id: string;
    title: string;
    url: string;
    pinyinVariants?: PinyinVariants;
}

interface EnhancedSearchResult {
    item: Item;
    score: number;
    behaviorScore: number;
    totalScore: number;
    matchType?: 'exact' | 'pinyin' | 'initial' | 'shuangpin' | 'fuzzy';
}

interface TabGroup {
    id: string;
    name: string;
    tabs: chrome.tabs.Tab[];
    domain: string;
}

interface SearchOptions {
    limit?: number;
    searchMode?: SearchMode;
    includeTypes?: ItemType[];
    excludeTypes?: ItemType[];
    applyFilters?: boolean;
    useBehaviorWeight?: boolean;
}

const defaultSearchOptions: Required<SearchOptions> = {
    limit: DefaultResultsMaxNum,
    searchMode: SearchMode.Strict,
    includeTypes: [ItemType.Tab, ItemType.Bookmark, ItemType.History],
    excludeTypes: [],
    applyFilters: true,
    useBehaviorWeight: true,
};

class UnifiedSearchManager {
    private searchEngine: SearchEngine;
    private pinyinEngine: PinyinEngine;
    private behaviorEngine: BehaviorEngine;
    private cacheManager: CacheManager;
    private items: Map<string, SearchItem>;
    private initialized: boolean = false;

    constructor() {
        this.searchEngine = new SearchEngine();
        this.pinyinEngine = new PinyinEngine(true, true);
        this.behaviorEngine = new BehaviorEngine();
        this.cacheManager = new CacheManager(2000, 10 * 60 * 1000);
        this.items = new Map();
    }

    async init(): Promise<void> {
        if (this.initialized) return;

        await this.behaviorEngine.loadFromStorage();
        await this.cacheManager.loadFromStorage();

        this.cacheManager.schedulePeriodicCleanup();
        this.initialized = true;

        log('UnifiedSearchManager initialized');
    }

    addItem(type: ItemType, id: string, title: string, url: string): void {
        if (!url || ExcludedURLs.indexOf(url) >= 0) return;

        const itemId = this.getItemId(type, id);
        const pinyinVariants = this.pinyinEngine.getPinyinVariants(title);

        const item: SearchItem = {
            type,
            id,
            title,
            url,
            pinyinVariants,
        };

        this.items.set(itemId, item);
        this.searchEngine.add(type, id, title, url);
        this.cacheManager.invalidateSearchCache();
    }

    removeItem(type: ItemType, id: string): void {
        const itemId = this.getItemId(type, id);
        this.items.delete(itemId);
        this.searchEngine.remove(type, id);
        this.cacheManager.invalidateSearchCache();
    }

    updateItem(type: ItemType, id: string, title: string, url: string): void {
        this.removeItem(type, id);
        this.addItem(type, id, title, url);
    }

    search(query: string, options: SearchOptions = {}): EnhancedSearchResult[] {
        const opts = { ...defaultSearchOptions, ...options };

        if (!query || query.trim().length === 0) {
            return this.getRecentItems(opts.limit);
        }

        const cacheKey = this.cacheManager.getSearchCacheKey(
            query,
            opts.limit,
            opts.searchMode.toString()
        );

        const cached = this.cacheManager.get<EnhancedSearchResult[]>(cacheKey);
        if (cached) {
            log('Returning cached search results');
            return cached;
        }

        const intention = this.pinyinEngine.extractIntention(query);
        const searchQuery = intention.keywords.join(' ');

        const baseResults = this.searchEngine.search(
            searchQuery,
            opts.limit * 2,
            opts.searchMode
        );

        let filteredResults = this.filterByType(baseResults, opts);

        if (opts.applyFilters) {
            filteredResults = this.applyBehaviorFilters(filteredResults);
        }

        const enhancedResults = this.enhanceResults(filteredResults, opts);

        const sortedResults = enhancedResults
            .sort((a, b) => b.totalScore - a.totalScore)
            .slice(0, opts.limit);

        this.cacheManager.set(cacheKey, sortedResults, 30 * 1000);

        log(`Search completed: ${sortedResults.length} results for "${query}"`);
        return sortedResults;
    }

    private filterByType(
        results: SearchResult[],
        options: Required<SearchOptions>
    ): SearchResult[] {
        return results.filter((result) => {
            const type = result.item.type;

            if (options.excludeTypes.length > 0 && options.excludeTypes.includes(type)) {
                return false;
            }

            if (
                options.includeTypes.length > 0 &&
                !options.includeTypes.includes(type)
            ) {
                return false;
            }

            return true;
        });
    }

    private applyBehaviorFilters(results: SearchResult[]): SearchResult[] {
        const itemsToFilter = results.map((r) => ({
            type: r.item.type,
            url: r.item.url,
            title: r.item.title,
        }));

        const filtered = this.behaviorEngine.applyFilters(itemsToFilter);
        const filteredUrls = new Set(filtered.map((f) => f.url));

        return results.filter((r) => filteredUrls.has(r.item.url));
    }

    private enhanceResults(
        results: SearchResult[],
        options: Required<SearchOptions>
    ): EnhancedSearchResult[] {
        return results.map((result) => {
            const behaviorScore = options.useBehaviorWeight
                ? this.behaviorEngine.getWeight(result.item.type, result.item.id)
                : 0;

            const searchScore = Math.max(0, 100 - result.score * 100);
            const totalScore = searchScore * 0.6 + behaviorScore * 0.4;

            return {
                item: result.item,
                score: searchScore,
                behaviorScore,
                totalScore,
                matchType: this.determineMatchType(result),
            };
        });
    }

    private determineMatchType(result: SearchResult): 'exact' | 'pinyin' | 'initial' | 'shuangpin' | 'fuzzy' {
        const field = result.matchField;
        if (!field) return 'exact';

        if (field === 'title' || field === 'url') return 'exact';
        if (field === 'pinyin_title') return 'pinyin';
        if (field === 'initial_title') return 'initial';
        if (field === 'shuangpin_title') return 'shuangpin';
        return 'fuzzy';
    }

    private getRecentItems(limit: number): EnhancedSearchResult[] {
        const topRecords = this.behaviorEngine.getTopRecords(limit);

        return topRecords.map((record) => {
            const itemId = this.getItemId(record.type, record.id);
            const item = this.items.get(itemId);

            return {
                item: {
                    type: record.type,
                    id: record.id,
                    url: record.url,
                    title: record.title,
                    pinyin_title: item?.pinyinVariants?.fullPinyin || '',
                    initial_title: item?.pinyinVariants?.initials || '',
                    shuangpin_title: item?.pinyinVariants?.shuangpin || '',
                },
                score: 100,
                behaviorScore: record.weight,
                totalScore: record.weight,
            };
        });
    }

    recordAccess(type: ItemType, id: string, url: string, title: string): void {
        this.behaviorEngine.recordAccess(type, id, url, title);
    }

    findDuplicateTabs(): Map<string, chrome.tabs.Tab[]> {
        const duplicates = new Map<string, chrome.tabs.Tab[]>();
        const tabs = this.cacheManager.getCachedTabs() || [];

        const urlMap = new Map<string, chrome.tabs.Tab[]>();

        for (const tab of tabs) {
            if (!tab.url) continue;

            const normalizedUrl = this.normalizeUrl(tab.url);
            if (!urlMap.has(normalizedUrl)) {
                urlMap.set(normalizedUrl, []);
            }
            urlMap.get(normalizedUrl)!.push(tab);
        }

        for (const [url, tabList] of urlMap) {
            if (tabList.length > 1) {
                duplicates.set(url, tabList);
            }
        }

        return duplicates;
    }

    groupTabsByDomain(): TabGroup[] {
        const tabs = this.cacheManager.getCachedTabs() || [];
        const domainGroups = new Map<string, TabGroup>();

        for (const tab of tabs) {
            if (!tab.url) continue;

            const domain = this.extractDomain(tab.url);
            if (!domain) continue;

            if (!domainGroups.has(domain)) {
                domainGroups.set(domain, {
                    id: domain,
                    name: domain,
                    tabs: [],
                    domain,
                });
            }

            domainGroups.get(domain)!.tabs.push(tab);
        }

        return Array.from(domainGroups.values()).sort(
            (a, b) => b.tabs.length - a.tabs.length
        );
    }

    async closeTabs(tabIds: number[]): Promise<void> {
        if (typeof chrome !== 'undefined' && chrome.tabs) {
            for (const tabId of tabIds) {
                try {
                    await chrome.tabs.remove(tabId);
                } catch (error) {
                    console.error(`Failed to close tab ${tabId}:`, error);
                }
            }
        }
    }

    async closeDuplicateTabs(): Promise<number> {
        const duplicates = this.findDuplicateTabs();
        let closedCount = 0;

        for (const [url, tabs] of duplicates) {
            tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));

            const tabsToClose = tabs.slice(1);
            const tabIds = tabsToClose.map((t) => t.id).filter((id) => id !== undefined) as number[];

            await this.closeTabs(tabIds);
            closedCount += tabIds.length;

            log(`Closed ${tabIds.length} duplicate tabs for ${url}`);
        }

        return closedCount;
    }

    private normalizeUrl(url: string): string {
        try {
            const urlObj = new URL(url);
            urlObj.hash = '';
            urlObj.search = '';
            return urlObj.toString();
        } catch {
            return url;
        }
    }

    private extractDomain(url: string): string {
        try {
            const urlObj = new URL(url);
            return urlObj.hostname.replace('www.', '');
        } catch {
            return '';
        }
    }

    private getItemId(type: ItemType, id: string): string {
        return `${type}-${id}`;
    }

    getStats(): {
        totalItems: number;
        cacheStats: CacheStats;
        behaviorStats: ReturnType<BehaviorEngine['getStats']>;
    } {
        return {
            totalItems: this.items.size,
            cacheStats: this.cacheManager.getStats(),
            behaviorStats: this.behaviorEngine.getStats(),
        };
    }

    getPinyinEngine(): PinyinEngine {
        return this.pinyinEngine;
    }

    getBehaviorEngine(): BehaviorEngine {
        return this.behaviorEngine;
    }

    getCacheManager(): CacheManager {
        return this.cacheManager;
    }

    async clearAll(): Promise<void> {
        this.items.clear();
        this.searchEngine = new SearchEngine();
        this.cacheManager.clear();
        this.behaviorEngine.clearAll();
    }
}

const unifiedSearchManager = new UnifiedSearchManager();

export { UnifiedSearchManager, unifiedSearchManager, EnhancedSearchResult, SearchOptions, TabGroup };
