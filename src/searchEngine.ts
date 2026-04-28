
import { ItemType, Item, log, ExcludedURLs, PinyinPart, SearchMode } from './common';
import { pinyin } from 'pinyin-pro';
import FlexSearch from 'flexsearch';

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
    tokenize: 'full',
    optimize: true,
    resolution: 9,
    minLength: 1,
};

const fieldBoostMap: Record<string, number> = {
    title: 3,
    url: 2,
    pinyin_title: 2.5,
    initial_title: 2,
    shuangpin_title: 1.5,
    searchText: 1,
};

class SearchEngine {
    private flexIndex: FlexSearch.Document<SearchDocument, true>;
    private documents: Map<string, SearchDocument>;
    private options: SearchEngineOptions;

    constructor(options: Partial<SearchEngineOptions> = {}) {
        this.options = { ...defaultOptions, ...options };
        this.documents = new Map();
        
        this.flexIndex = new FlexSearch.Document<SearchDocument, true>({
            tokenize: this.options.tokenize,
            optimize: this.options.optimize,
            resolution: this.options.resolution,
            minLength: this.options.minLength,
            document: {
                id: 'id',
                index: [
                    'title',
                    'url',
                    'pinyin_title',
                    'initial_title',
                    'shuangpin_title',
                    'searchText',
                ],
                store: true,
            },
        } as any);
    }

    add(type: ItemType, id: string, title: string, url: string): void {
        if (!url || ExcludedURLs.indexOf(url) >= 0) return;

        const result = pinyin(title, { type: 'all', toneType: 'none', nonZh: 'consecutive' });
        const initials = this.buildInitials(result);
        const pinyins = this.buildPinyins(result);
        const shuangpins = this.buildShuangpins(result);
        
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

        this.documents.set(docId, doc);
        this.flexIndex.add(doc);
        log('added to index:', doc.title);
    }

    remove(type: ItemType, id: string): void {
        const docId = this.getDocId(type, id);
        this.documents.delete(docId);
        this.flexIndex.remove(docId);
        log('removed from index:', docId);
    }

    update(type: ItemType, id: string, title: string, url: string): void {
        this.remove(type, id);
        this.add(type, id, title, url);
    }

    search(query: string, limit: number, mode: SearchMode): SearchResult[] {
        if (!query || query.trim().length === 0) return [];

        const processedQuery = this.processQuery(query, mode);
        log('searching with FlexSearch:', processedQuery);

        const searchResults = this.flexIndex.search(processedQuery, {
            limit,
            enrich: true,
        } as any);

        const resultsMap = new Map<string, SearchResult>();

        for (const result of searchResults) {
            const fieldBoost = fieldBoostMap[result.field] || 1;
            for (const match of result.result) {
                const docId = typeof match === 'object' ? (match as any).id : String(match);
                const doc = this.documents.get(docId);
                
                if (doc) {
                    const existing = resultsMap.get(docId);
                    const baseScore = typeof match === 'object' ? (match as any).score || 0 : 0;
                    const score = baseScore * fieldBoost;
                    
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
                }
            }
        }

        const results = Array.from(resultsMap.values())
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);

        log('FlexSearch results:', results.length);
        return results;
    }

    getDocCount(): number {
        return this.documents.size;
    }

    clear(): void {
        this.documents.clear();
        this.flexIndex = new FlexSearch.Document<SearchDocument, true>({
            tokenize: this.options.tokenize,
            optimize: this.options.optimize,
            resolution: this.options.resolution,
            minLength: this.options.minLength,
            document: {
                id: 'id',
                index: [
                    'title',
                    'url',
                    'pinyin_title',
                    'initial_title',
                    'shuangpin_title',
                    'searchText',
                ],
                store: true,
            },
        } as any);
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

    private buildInitials(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) s += p.first;
        }
        return s;
    }

    private buildPinyins(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) s += p.pinyin + '';
        }
        return s;
    }

    private buildShuangpins(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) s += this.buildShuangpin(p) + '';
        }
        return s;
    }

    private buildShuangpin(p: PinyinPart): string {
        if (!p.isZh) return '';
        return this.pinyin2charFn(p.initial) + this.pinyin2charFn(p.final);
    }

    private pinyin2charFn(s: string): string {
        if (s.length == 1 || !pinyin2char.has(s)) return s;
        return pinyin2char.get(s)!;
    }
}

export { SearchEngine, SearchResult, SearchDocument };
