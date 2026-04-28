
import { ItemType, Item, log, ExcludedURLs, PinyinPart, SearchMode } from './common';
import { pinyin } from 'pinyin-pro';
import FlexSearch from 'flexsearch';
import Fuse from 'fuse.js';

const pinyin2char = new Map<string, string>([
    ['iu', 'q'], ['ei', 'w'], ['uan', 'r'], ['un', 'y'],
    ['sh', 'u'], ['ch', 'i'], ['uo', 'o'], ['ie', 'p'],
    ['ong', 's'], ['iong', 's'], ['ai', 'd'], ['en', 'f'],
    ['eng', 'g'], ['ang', 'h'], ['an', 'j'], ['ing', 'k'],
    ['uai', 'k'], ['iang', 'l'], ['uang', 'l'], ['ou', 'z'],
    ['ia', 'x'], ['ua', 'x'], ['ao', 'c'], ['zh', 'v'],
    ['ui', 'v'], ['in', 'b'], ['iao', 'n'], ['ian', 'm'],
]);

interface SearchDocument {
    id: string;
    type: ItemType;
    title: string;
    url: string;
    pinyin_title: string;
    initial_title: string;
    shuangpin_title: string;
    searchText: string;
}

interface SearchResult {
    item: Item;
    score: number;
    matchField?: string;
}

interface SearchEngineOptions {
    tokenize: 'strict' | 'forward' | 'reverse' | 'full';
    optimize: boolean;
    resolution: number;
    minLength: number;
}

const defaultOptions: SearchEngineOptions = {
    tokenize: 'forward',
    optimize: true,
    resolution: 9,
    minLength: 1,
};

const fieldBoostMap: Record<string, number> = {
    initial_title: 4,
    pinyin_title: 3.5,
    shuangpin_title: 3,
    title: 2.5,
    url: 2,
    searchText: 1,
};

const fuseOptions: Fuse.IFuseOptions<Item> = {
    includeScore: true,
    shouldSort: true,
    minMatchCharLength: 2,
    useExtendedSearch: true,
    ignoreLocation: true,
    keys: [
        { name: 'initial_title', weight: 4 },
        { name: 'pinyin_title', weight: 3.5 },
        { name: 'shuangpin_title', weight: 3 },
        { name: 'title', weight: 2.5 },
        { name: 'url', weight: 2 },
    ]
};

class SearchEngine {
    private flexIndex: FlexSearch.Document<SearchDocument, true> | null = null;
    private fuse: Fuse<Item>;
    private documents: Map<string, SearchDocument>;
    private itemsMap: Map<string, Item>;
    private options: SearchEngineOptions;
    private useFlexSearch: boolean = true;

    constructor(options: Partial<SearchEngineOptions> = {}) {
        this.options = { ...defaultOptions, ...options };
        this.documents = new Map();
        this.itemsMap = new Map();
        this.fuse = new Fuse<Item>([], fuseOptions);
        
        try {
            this.initFlexSearch();
            log('[SearchEngine] FlexSearch initialized successfully');
        } catch (error) {
            log('[SearchEngine] FlexSearch initialization failed, falling back to Fuse.js:', error);
            this.useFlexSearch = false;
        }
    }

    private initFlexSearch(): void {
        this.flexIndex = new FlexSearch.Document<SearchDocument, true>({
            preset: 'score',
            tokenize: this.options.tokenize,
            optimize: this.options.optimize,
            resolution: this.options.resolution,
            minLength: this.options.minLength,
            document: {
                id: 'id',
                index: [
                    'initial_title',
                    'pinyin_title',
                    'shuangpin_title',
                    'title',
                    'url',
                    'searchText',
                ],
                store: true,
            },
        } as any);
    }

    add(type: ItemType, id: string, title: string, url: string): void {
        log(`[SearchEngine.add] Start - type: ${type}, id: ${id}, title: "${title}", url: "${url}"`);
        
        if (!url) {
            log('[SearchEngine.add] SKIPPED: url is empty');
            return;
        }
        
        if (ExcludedURLs.indexOf(url) >= 0) {
            log('[SearchEngine.add] SKIPPED: url is in ExcludedURLs');
            return;
        }

        try {
            log('[SearchEngine.add] Calling pinyin-pro with title:', title);
            const pinyinResult = pinyin(title, { type: 'all', toneType: 'none', nonZh: 'consecutive' });
            log('[SearchEngine.add] pinyin-pro result type:', typeof pinyinResult);
            log('[SearchEngine.add] pinyin-pro result:', JSON.stringify(pinyinResult, null, 2));
            
            if (!pinyinResult) {
                log('[SearchEngine.add] ERROR: pinyin returned null/undefined');
                return;
            }
            
            if (!Array.isArray(pinyinResult)) {
                log('[SearchEngine.add] ERROR: pinyin result is not an array, type:', typeof pinyinResult);
                return;
            }
            
            log('[SearchEngine.add] pinyin result length:', pinyinResult.length);
            
            const initials = this.buildInitials(pinyinResult as any);
            const pinyins = this.buildPinyins(pinyinResult as any);
            const shuangpins = this.buildShuangpins(pinyinResult as any);
            
            log('[SearchEngine.add] Processed - initials:', `"${initials}"`, 'pinyins:', `"${pinyins}"`, 'shuangpins:', `"${shuangpins}"`);
            
            const docId = this.getDocId(type, id);
            const doc: SearchDocument = {
                id: docId,
                type,
                title,
                url,
                pinyin_title: pinyins,
                initial_title: initials,
                shuangpin_title: shuangpins,
                searchText: `${title} ${url} ${pinyins} ${initials} ${shuangpins}`,
            };

            const item: Item = {
                type,
                id,
                title,
                url,
                pinyin_title: pinyins,
                initial_title: initials,
                shuangpin_title: shuangpins,
            };

            this.documents.set(docId, doc);
            this.itemsMap.set(docId, item);

            if (this.useFlexSearch && this.flexIndex) {
                try {
                    this.flexIndex.add(doc);
                    log('[SearchEngine.add] Added to FlexSearch - docId:', docId);
                } catch (flexError) {
                    log('[SearchEngine.add] FlexSearch add failed, falling back to Fuse only:', flexError);
                    this.useFlexSearch = false;
                }
            }

            try {
                this.fuse.add(item);
                log('[SearchEngine.add] Added to Fuse - docId:', docId);
            } catch (fuseError) {
                log('[SearchEngine.add] Fuse add failed:', fuseError);
            }

            log('[SearchEngine.add] SUCCESS - Total docs now:', this.documents.size);
        } catch (error) {
            log('[SearchEngine.add] FAILED with error:', error);
            log('[SearchEngine.add] Error stack:', (error as Error)?.stack);
        }
    }

    remove(type: ItemType, id: string): void {
        log('[SearchEngine.remove] type:', type, 'id:', id);
        const docId = this.getDocId(type, id);
        
        this.documents.delete(docId);
        this.itemsMap.delete(docId);

        if (this.useFlexSearch && this.flexIndex) {
            try {
                this.flexIndex.remove(docId);
            } catch (e) {
                log('[SearchEngine.remove] FlexSearch remove error:', e);
            }
        }

        try {
            this.fuse.remove((doc: Item) => doc.type === type && doc.id === id);
        } catch (e) {
            log('[SearchEngine.remove] Fuse remove error:', e);
        }
    }

    update(type: ItemType, id: string, title: string, url: string): void {
        log('[SearchEngine.update] type:', type, 'id:', id);
        this.remove(type, id);
        this.add(type, id, title, url);
    }

    search(query: string, limit: number, mode: SearchMode): SearchResult[] {
        log('[SearchEngine.search] ========================================');
        log('[SearchEngine.search] START - query:', `"${query}"`, 'limit:', limit, 'mode:', mode);
        log('[SearchEngine.search] Total indexed docs:', this.documents.size);
        log('[SearchEngine.search] Use FlexSearch:', this.useFlexSearch);

        if (!query || query.trim().length === 0) {
            log('[SearchEngine.search] Empty query, returning []');
            return [];
        }

        const processedQuery = this.processQuery(query, mode);
        log('[SearchEngine.search] Processed query:', `"${processedQuery}"`);

        let results: SearchResult[] = [];

        if (this.useFlexSearch && this.flexIndex && this.documents.size > 0) {
            try {
                log('[SearchEngine.search] Trying FlexSearch...');
                results = this.searchWithFlexSearch(processedQuery, limit);
                log('[SearchEngine.search] FlexSearch returned', results.length, 'results');
            } catch (error) {
                log('[SearchEngine.search] FlexSearch failed:', error);
                this.useFlexSearch = false;
            }
        }

        if (results.length === 0 || !this.useFlexSearch) {
            try {
                log('[SearchEngine.search] Trying Fuse.js...');
                results = this.searchWithFuse(processedQuery, limit, mode);
                log('[SearchEngine.search] Fuse returned', results.length, 'results');
            } catch (error) {
                log('[SearchEngine.search] Fuse search failed:', error);
            }
        }

        log('[SearchEngine.search] FINAL results count:', results.length);
        if (results.length > 0) {
            log('[SearchEngine.search] First result:', JSON.stringify(results[0].item));
        } else {
            log('[SearchEngine.search] WARNING: No results found!');
            log('[SearchEngine.search] Diagnostics:');
            log('[SearchEngine.search]  - Documents in map:', this.documents.size);
            log('[SearchEngine.search]  - Query processed:', `"${processedQuery}"`);
            
            const allDocs = Array.from(this.documents.values());
            if (allDocs.length > 0) {
                log('[SearchEngine.search]  - Sample docs (first 3):');
                allDocs.slice(0, 3).forEach((doc, idx) => {
                    log(`[SearchEngine.search]    [${idx}] title: "${doc.title}"`);
                    log(`[SearchEngine.search]        initials: "${doc.initial_title}"`);
                    log(`[SearchEngine.search]        pinyin: "${doc.pinyin_title}"`);
                    log(`[SearchEngine.search]        shuangpin: "${doc.shuangpin_title}"`);
                });
            }
        }
        log('[SearchEngine.search] ========================================');

        return results;
    }

    private searchWithFlexSearch(query: string, limit: number): SearchResult[] {
        if (!this.flexIndex) return [];

        const searchResults = this.flexIndex.search(query, {
            limit: limit * 2,
            enrich: true,
        } as any);

        log('[SearchEngine.searchWithFlexSearch] Raw result type:', typeof searchResults);
        log('[SearchEngine.searchWithFlexSearch] Is array?:', Array.isArray(searchResults));
        if (Array.isArray(searchResults)) {
            log('[SearchEngine.searchWithFlexSearch] Result array length:', searchResults.length);
            searchResults.forEach((r: any, i: number) => {
                log(`[SearchEngine.searchWithFlexSearch]   Result[${i}]: field="${r?.field}", result=`, JSON.stringify(r?.result));
            });
        }

        const resultsMap = new Map<string, SearchResult>();

        if (!searchResults || !Array.isArray(searchResults)) {
            log('[SearchEngine.searchWithFlexSearch] Invalid searchResults:', searchResults);
            return [];
        }

        for (const result of searchResults) {
            const fieldBoost = fieldBoostMap[result.field] || 1;
            log('[SearchEngine.searchWithFlexSearch] Processing field:', result.field, 'boost:', fieldBoost);
            
            const resultArray = Array.isArray(result.result) ? result.result : [];
            log('[SearchEngine.searchWithFlexSearch] Result count for field:', resultArray.length);

            for (const match of resultArray) {
                const docId = typeof match === 'object' 
                    ? ((match as any).id || (match as any).doc?.id) 
                    : String(match);
                
                log('[SearchEngine.searchWithFlexSearch] Match docId:', docId);
                
                const doc = this.documents.get(docId);
                
                if (doc) {
                    const existing = resultsMap.get(docId);
                    const baseScore = typeof match === 'object' 
                        ? ((match as any).score || (match as any).doc?.score || 0.5)
                        : 0.5;
                    const score = baseScore * fieldBoost;
                    
                    log('[SearchEngine.searchWithFlexSearch] Found doc:', doc.title, 'score:', score);

                    if (!existing || score > existing.score) {
                        resultsMap.set(docId, {
                            item: {
                                type: doc.type,
                                id: this.extractItemId(docId),
                                title: doc.title,
                                url: doc.url,
                                pinyin_title: doc.pinyin_title,
                                initial_title: doc.initial_title,
                                shuangpin_title: doc.shuangpin_title,
                            },
                            score,
                            matchField: result.field,
                        });
                    }
                } else {
                    log('[SearchEngine.searchWithFlexSearch] WARNING: doc not found in documents map for id:', docId);
                }
            }
        }

        const results = Array.from(resultsMap.values())
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);

        return results;
    }

    private searchWithFuse(query: string, limit: number, mode: SearchMode): SearchResult[] {
        let searchQuery = query;
        
        if (mode === SearchMode.Strict) {
            searchQuery = query.split(' ').map((s: string) => "'" + s).join(' ');
        }

        log('[SearchEngine.searchWithFuse] Fuse search query:', `"${searchQuery}"`);

        const fuseResults = this.fuse.search(searchQuery, { limit: limit * 2 });
        
        log('[SearchEngine.searchWithFuse] Fuse raw results count:', fuseResults.length);
        if (fuseResults.length > 0) {
            log('[SearchEngine.searchWithFuse] First fuse result:', JSON.stringify(fuseResults[0]));
        }

        return fuseResults.map((fr, idx) => {
            log(`[SearchEngine.searchWithFuse] Result[${idx}]:`, fr.item.title, 'score:', fr.score);
            return {
                item: fr.item,
                score: fr.score || 0.5,
                matchField: 'fuse',
            };
        }).slice(0, limit);
    }

    getDocCount(): number {
        return this.documents.size;
    }

    clear(): void {
        log('[SearchEngine.clear] Clearing all data');
        this.documents.clear();
        this.itemsMap.clear();
        
        try {
            this.initFlexSearch();
            log('[SearchEngine.clear] FlexSearch reinitialized');
        } catch (error) {
            log('[SearchEngine.clear] FlexSearch reinit failed:', error);
            this.useFlexSearch = false;
        }

        try {
            this.fuse = new Fuse<Item>([], fuseOptions);
            log('[SearchEngine.clear] Fuse reinitialized');
        } catch (error) {
            log('[SearchEngine.clear] Fuse reinit failed:', error);
        }
    }

    private getDocId(type: ItemType, id: string): string {
        return `${type}-${id}`;
    }

    private extractItemId(docId: string): string {
        const parts = docId.split('-');
        return parts.slice(1).join('-');
    }

    private processQuery(query: string, mode: SearchMode): string {
        let processed = query.trim().toLowerCase();
        
        if (mode === SearchMode.Strict) {
            return processed;
        }
        
        return processed;
    }

    private buildInitials(parts: any[]): string {
        log('[SearchEngine.buildInitials] parts type:', typeof parts);
        log('[SearchEngine.buildInitials] parts is array?:', Array.isArray(parts));
        
        if (!parts) {
            log('[SearchEngine.buildInitials] WARNING: parts is null/undefined');
            return '';
        }
        
        if (!Array.isArray(parts)) {
            log('[SearchEngine.buildInitials] WARNING: parts is not array:', JSON.stringify(parts));
            return '';
        }

        let s = '';
        for (const p of parts) {
            log('[SearchEngine.buildInitials] Processing part:', JSON.stringify(p));
            if (p && p.isZh && p.first) {
                s += p.first;
                log('[SearchEngine.buildInitials] Added Chinese char first:', p.first);
            } else if (p && !p.isZh && p.origin) {
                s += p.origin.charAt(0);
                log('[SearchEngine.buildInitials] Added non-Chinese char first:', p.origin.charAt(0));
            }
        }
        const result = s.toLowerCase();
        log('[SearchEngine.buildInitials] FINAL result:', `"${result}"`);
        return result;
    }

    private buildPinyins(parts: any[]): string {
        if (!parts || !Array.isArray(parts)) return '';

        let s = '';
        for (const p of parts) {
            if (p && p.isZh && p.pinyin) {
                s += p.pinyin;
            } else if (p && !p.isZh && p.origin) {
                s += p.origin;
            }
        }
        const result = s.toLowerCase();
        log('[SearchEngine.buildPinyins] Result:', `"${result}"`);
        return result;
    }

    private buildShuangpins(parts: any[]): string {
        if (!parts || !Array.isArray(parts)) return '';

        let s = '';
        for (const p of parts) {
            if (p && p.isZh) {
                s += this.buildShuangpin(p) + '';
            } else if (p && !p.isZh && p.origin) {
                s += p.origin;
            }
        }
        const result = s.toLowerCase();
        log('[SearchEngine.buildShuangpins] Result:', `"${result}"`);
        return result;
    }

    private buildShuangpin(p: any): string {
        if (!p || !p.isZh) return '';
        return this.pinyin2charFn(p.initial) + this.pinyin2charFn(p.final);
    }

    private pinyin2charFn(s: string): string {
        if (s.length === 1 || !pinyin2char.has(s)) return s;
        return pinyin2char.get(s)!;
    }
}

export { SearchEngine, SearchResult, SearchDocument };
