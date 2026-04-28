
import { ItemType, Item, log } from './common';

interface CacheEntry {
    data: any;
    timestamp: number;
    ttl: number;
}

interface IndexUpdate {
    type: 'add' | 'remove' | 'update';
    itemType: ItemType;
    id: string;
    timestamp: number;
}

interface CacheStats {
    hitCount: number;
    missCount: number;
    evictionCount: number;
    size: number;
}

class CacheManager {
    private cache: Map<string, CacheEntry>;
    private pendingUpdates: IndexUpdate[];
    private stats: CacheStats;
    private maxSize: number;
    private defaultTTL: number;
    private readonly CACHE_KEY = 'pinyin_search_cache';
    private batchTimer: number | null;
    private batchInterval: number;

    constructor(maxSize: number = 1000, defaultTTL: number = 5 * 60 * 1000) {
        this.cache = new Map();
        this.pendingUpdates = [];
        this.maxSize = maxSize;
        this.defaultTTL = defaultTTL;
        this.batchTimer = null;
        this.batchInterval = 500;
        this.stats = {
            hitCount: 0,
            missCount: 0,
            evictionCount: 0,
            size: 0,
        };
        this.loadFromStorage();
    }

    get<T>(key: string): T | null {
        const entry = this.cache.get(key);
        
        if (!entry) {
            this.stats.missCount++;
            return null;
        }

        if (Date.now() > entry.timestamp + entry.ttl) {
            this.cache.delete(key);
            this.stats.missCount++;
            return null;
        }

        this.stats.hitCount++;
        this.cache.delete(key);
        this.cache.set(key, entry);
        
        return entry.data as T;
    }

    set<T>(key: string, data: T, ttl?: number): void {
        if (this.cache.size >= this.maxSize) {
            this.evictLRU();
        }

        this.cache.set(key, {
            data,
            timestamp: Date.now(),
            ttl: ttl || this.defaultTTL,
        });

        this.stats.size = this.cache.size;
    }

    delete(key: string): boolean {
        const existed = this.cache.has(key);
        this.cache.delete(key);
        this.stats.size = this.cache.size;
        return existed;
    }

    clear(): void {
        this.cache.clear();
        this.stats.size = 0;
        this.saveToStorage();
    }

    has(key: string): boolean {
        const entry = this.cache.get(key);
        if (!entry) return false;
        if (Date.now() > entry.timestamp + entry.ttl) {
            this.cache.delete(key);
            return false;
        }
        return true;
    }

    queueUpdate(update: IndexUpdate): void {
        this.pendingUpdates.push(update);
        this.scheduleBatchProcess();
    }

    private scheduleBatchProcess(): void {
        if (this.batchTimer !== null) {
            return;
        }

        this.batchTimer = window.setTimeout(() => {
            this.processBatch();
            this.batchTimer = null;
        }, this.batchInterval);
    }

    private processBatch(): void {
        if (this.pendingUpdates.length === 0) return;

        const updatesByType = new Map<ItemType, IndexUpdate[]>();

        for (const update of this.pendingUpdates) {
            if (!updatesByType.has(update.itemType)) {
                updatesByType.set(update.itemType, []);
            }
            updatesByType.get(update.itemType)!.push(update);
        }

        for (const [itemType, updates] of updatesByType) {
            const latestUpdates = this.deduplicateUpdates(updates);
            log(`Processing ${latestUpdates.length} batched updates for type ${itemType}`);
        }

        this.pendingUpdates = [];
    }

    private deduplicateUpdates(updates: IndexUpdate[]): IndexUpdate[] {
        const latestById = new Map<string, IndexUpdate>();

        for (const update of updates) {
            const existing = latestById.get(update.id);
            if (!existing || update.timestamp > existing.timestamp) {
                latestById.set(update.id, update);
            }
        }

        return Array.from(latestById.values());
    }

    private evictLRU(): void {
        const keys = this.cache.keys();
        const firstKey = keys.next().value;
        
        if (firstKey) {
            this.cache.delete(firstKey);
            this.stats.evictionCount++;
            this.stats.size = this.cache.size;
        }
    }

    getCacheKey(type: ItemType, id: string): string {
        return `item_${type}_${id}`;
    }

    getSearchCacheKey(query: string, limit: number, mode: string): string {
        return `search_${query}_${limit}_${mode}`;
    }

    getStats(): CacheStats {
        return { ...this.stats };
    }

    resetStats(): void {
        this.stats = {
            hitCount: 0,
            missCount: 0,
            evictionCount: 0,
            size: this.cache.size,
        };
    }

    async loadFromStorage(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const result = await chrome.storage.local.get([this.CACHE_KEY]);
                
                if (result[this.CACHE_KEY]) {
                    const stored = result[this.CACHE_KEY] as {
                        cache: Record<string, CacheEntry>;
                        stats: CacheStats;
                    };
                    
                    this.cache = new Map(Object.entries(stored.cache));
                    this.stats = stored.stats || this.stats;
                    
                    this.cleanExpiredEntries();
                }
            }
        } catch (error) {
            console.error('Failed to load cache:', error);
        }
    }

    async saveToStorage(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const cacheObject = Object.fromEntries(this.cache);
                await chrome.storage.local.set({
                    [this.CACHE_KEY]: {
                        cache: cacheObject,
                        stats: this.stats,
                    },
                });
            }
        } catch (error) {
            console.error('Failed to save cache:', error);
        }
    }

    private cleanExpiredEntries(): void {
        const now = Date.now();
        const expiredKeys: string[] = [];

        for (const [key, entry] of this.cache.entries()) {
            if (now > entry.timestamp + entry.ttl) {
                expiredKeys.push(key);
            }
        }

        for (const key of expiredKeys) {
            this.cache.delete(key);
        }

        if (expiredKeys.length > 0) {
            this.stats.size = this.cache.size;
            log(`Cleaned ${expiredKeys.length} expired cache entries`);
        }
    }

    schedulePeriodicCleanup(interval: number = 60000): void {
        setInterval(() => {
            this.cleanExpiredEntries();
        }, interval);
    }

    async cacheBookmarkTree(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.bookmarks) {
                const tree = await chrome.bookmarks.getTree();
                this.set('bookmark_tree', tree, 10 * 60 * 1000);
                log('Bookmark tree cached');
            }
        } catch (error) {
            console.error('Failed to cache bookmark tree:', error);
        }
    }

    getCachedBookmarkTree(): chrome.bookmarks.BookmarkTreeNode[] | null {
        return this.get<chrome.bookmarks.BookmarkTreeNode[]>('bookmark_tree');
    }

    async cacheAllTabs(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.tabs) {
                const tabs = await chrome.tabs.query({});
                this.set('all_tabs', tabs, 30 * 1000);
                log('Tabs cached');
            }
        } catch (error) {
            console.error('Failed to cache tabs:', error);
        }
    }

    getCachedTabs(): chrome.tabs.Tab[] | null {
        return this.get<chrome.tabs.Tab[]>('all_tabs');
    }

    invalidateType(type: ItemType): void {
        const keysToDelete: string[] = [];
        const typePrefix = `item_${type}_`;

        for (const key of this.cache.keys()) {
            if (key.startsWith(typePrefix) || key.startsWith('search_')) {
                keysToDelete.push(key);
            }
        }

        for (const key of keysToDelete) {
            this.cache.delete(key);
        }

        this.stats.size = this.cache.size;
        log(`Invalidated ${keysToDelete.length} cache entries for type ${type}`);
    }

    invalidateSearchCache(): void {
        const keysToDelete: string[] = [];

        for (const key of this.cache.keys()) {
            if (key.startsWith('search_')) {
                keysToDelete.push(key);
            }
        }

        for (const key of keysToDelete) {
            this.cache.delete(key);
        }

        this.stats.size = this.cache.size;
        log(`Invalidated ${keysToDelete.length} search cache entries`);
    }

    setMaxSize(size: number): void {
        this.maxSize = size;
    }

    getMaxSize(): number {
        return this.maxSize;
    }

    getSize(): number {
        return this.cache.size;
    }
}

export { CacheManager, CacheEntry, IndexUpdate, CacheStats };
