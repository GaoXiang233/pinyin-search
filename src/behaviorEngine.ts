
import { ItemType } from './common';

interface BehaviorRecord {
    id: string;
    type: ItemType;
    url: string;
    title: string;
    accessCount: number;
    lastAccessTime: number;
    createdTime: number;
    activeTime: number;
    weight: number;
}

interface WeightConfig {
    accessCountWeight: number;
    recencyWeight: number;
    activityWeight: number;
    recencyHalfLife: number;
    activityDecayRate: number;
}

const defaultWeightConfig: WeightConfig = {
    accessCountWeight: 0.3,
    recencyWeight: 0.4,
    activityWeight: 0.3,
    recencyHalfLife: 7 * 24 * 60 * 60 * 1000,
    activityDecayRate: 0.1,
};

interface FilterRule {
    id: string;
    name: string;
    pattern: string;
    patternType: 'url' | 'title' | 'domain';
    action: 'include' | 'exclude';
    enabled: boolean;
    priority: number;
}

interface UserPreferences {
    preferredTypes: ItemType[];
    excludeDomains: string[];
    favoriteUrls: string[];
    customRules: FilterRule[];
    weightConfig: WeightConfig;
}

class BehaviorEngine {
    private records: Map<string, BehaviorRecord>;
    private preferences: UserPreferences;
    private config: WeightConfig;
    private readonly STORAGE_KEY = 'pinyin_search_behavior';
    private readonly PREFERENCES_KEY = 'pinyin_search_preferences';

    constructor() {
        this.records = new Map();
        this.config = { ...defaultWeightConfig };
        this.preferences = {
            preferredTypes: [ItemType.Tab, ItemType.Bookmark, ItemType.History],
            excludeDomains: [],
            favoriteUrls: [],
            customRules: [],
            weightConfig: { ...defaultWeightConfig },
        };
        this.loadFromStorage();
    }

    recordAccess(type: ItemType, id: string, url: string, title: string): void {
        const recordId = this.getRecordId(type, id);
        const now = Date.now();

        let record = this.records.get(recordId);

        if (record) {
            record.accessCount++;
            record.lastAccessTime = now;
            record.activeTime += this.calculateActiveTime(record);
            record.title = title;
        } else {
            record = {
                id: recordId,
                type,
                url,
                title,
                accessCount: 1,
                lastAccessTime: now,
                createdTime: now,
                activeTime: 0,
                weight: 0,
            };
        }

        record.weight = this.calculateWeight(record);
        this.records.set(recordId, record);
        this.saveToStorage();
    }

    getWeight(type: ItemType, id: string): number {
        const recordId = this.getRecordId(type, id);
        const record = this.records.get(recordId);
        return record ? record.weight : 0;
    }

    getRecord(type: ItemType, id: string): BehaviorRecord | undefined {
        const recordId = this.getRecordId(type, id);
        return this.records.get(recordId);
    }

    getAllRecords(): BehaviorRecord[] {
        return Array.from(this.records.values());
    }

    getTopRecords(limit: number = 10): BehaviorRecord[] {
        return Array.from(this.records.values())
            .sort((a, b) => b.weight - a.weight)
            .slice(0, limit);
    }

    calculateWeight(record: BehaviorRecord): number {
        const now = Date.now();

        const accessCountScore = this.normalizeAccessCount(record.accessCount);
        const recencyScore = this.calculateRecencyScore(record.lastAccessTime, now);
        const activityScore = this.calculateActivityScore(record.activeTime, now);

        const weight =
            accessCountScore * this.config.accessCountWeight +
            recencyScore * this.config.recencyWeight +
            activityScore * this.config.activityWeight;

        const preferenceBonus = this.getPreferenceBonus(record);

        return Math.min(100, weight + preferenceBonus);
    }

    private normalizeAccessCount(count: number): number {
        const maxCount = Math.max(...Array.from(this.records.values(), r => r.accessCount), 1);
        return (count / maxCount) * 100;
    }

    private calculateRecencyScore(lastAccess: number, now: number): number {
        const timeDiff = now - lastAccess;
        const halfLife = this.config.recencyHalfLife;
        const decay = Math.pow(0.5, timeDiff / halfLife);
        return decay * 100;
    }

    private calculateActivityScore(activeTime: number, now: number): number {
        if (activeTime === 0) return 0;
        const decayFactor = Math.exp(-this.config.activityDecayRate);
        return Math.min(100, activeTime * decayFactor);
    }

    private calculateActiveTime(record: BehaviorRecord): number {
        const timeSinceLastAccess = Date.now() - record.lastAccessTime;
        const hoursSinceLastAccess = timeSinceLastAccess / (1000 * 60 * 60);
        
        if (hoursSinceLastAccess < 1) return 3;
        if (hoursSinceLastAccess < 24) return 2;
        if (hoursSinceLastAccess < 168) return 1;
        return 0;
    }

    private getPreferenceBonus(record: BehaviorRecord): number {
        let bonus = 0;

        if (this.preferences.preferredTypes.includes(record.type)) {
            bonus += 10;
        }

        const domain = this.extractDomain(record.url);
        if (this.preferences.favoriteUrls.includes(record.url)) {
            bonus += 20;
        }

        if (this.preferences.excludeDomains.includes(domain)) {
            bonus -= 50;
        }

        return bonus;
    }

    private extractDomain(url: string): string {
        try {
            const urlObj = new URL(url);
            return urlObj.hostname;
        } catch {
            return '';
        }
    }

    applyFilters(items: { type: ItemType; url: string; title: string }[]): { type: ItemType; url: string; title: string }[] {
        return items.filter(item => {
            const domain = this.extractDomain(item.url);
            
            if (this.preferences.excludeDomains.includes(domain)) {
                return false;
            }

            for (const rule of this.preferences.customRules) {
                if (!rule.enabled) continue;

                let matched = false;
                switch (rule.patternType) {
                    case 'url':
                        matched = item.url.includes(rule.pattern);
                        break;
                    case 'title':
                        matched = item.title.includes(rule.pattern);
                        break;
                    case 'domain':
                        matched = domain === rule.pattern || domain.endsWith(`.${rule.pattern}`);
                        break;
                }

                if (matched) {
                    return rule.action === 'include';
                }
            }

            return true;
        });
    }

    async loadFromStorage(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const result = await chrome.storage.local.get([this.STORAGE_KEY, this.PREFERENCES_KEY]);
                
                if (result[this.STORAGE_KEY]) {
                    const records = result[this.STORAGE_KEY] as Record<string, BehaviorRecord>;
                    this.records = new Map(Object.entries(records));
                }

                if (result[this.PREFERENCES_KEY]) {
                    this.preferences = { ...this.preferences, ...result[this.PREFERENCES_KEY] };
                    this.config = { ...this.config, ...this.preferences.weightConfig };
                }
            }
        } catch (error) {
            console.error('Failed to load behavior data:', error);
        }
    }

    async saveToStorage(): Promise<void> {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const recordsObject = Object.fromEntries(this.records);
                await chrome.storage.local.set({
                    [this.STORAGE_KEY]: recordsObject,
                    [this.PREFERENCES_KEY]: this.preferences,
                });
            }
        } catch (error) {
            console.error('Failed to save behavior data:', error);
        }
    }

    updatePreferences(preferences: Partial<UserPreferences>): void {
        this.preferences = { ...this.preferences, ...preferences };
        if (preferences.weightConfig) {
            this.config = { ...this.config, ...preferences.weightConfig };
        }
        this.saveToStorage();
    }

    addFilterRule(rule: Omit<FilterRule, 'id'>): void {
        const id = Date.now().toString(36) + Math.random().toString(36).substr(2);
        this.preferences.customRules.push({ ...rule, id });
        this.saveToStorage();
    }

    removeFilterRule(id: string): void {
        this.preferences.customRules = this.preferences.customRules.filter(r => r.id !== id);
        this.saveToStorage();
    }

    addFavoriteUrl(url: string): void {
        if (!this.preferences.favoriteUrls.includes(url)) {
            this.preferences.favoriteUrls.push(url);
            this.saveToStorage();
        }
    }

    removeFavoriteUrl(url: string): void {
        this.preferences.favoriteUrls = this.preferences.favoriteUrls.filter(u => u !== url);
        this.saveToStorage();
    }

    addExcludeDomain(domain: string): void {
        if (!this.preferences.excludeDomains.includes(domain)) {
            this.preferences.excludeDomains.push(domain);
            this.saveToStorage();
        }
    }

    removeExcludeDomain(domain: string): void {
        this.preferences.excludeDomains = this.preferences.excludeDomains.filter(d => d !== domain);
        this.saveToStorage();
    }

    getPreferences(): UserPreferences {
        return { ...this.preferences };
    }

    getConfig(): WeightConfig {
        return { ...this.config };
    }

    clearAll(): void {
        this.records.clear();
        this.saveToStorage();
    }

    private getRecordId(type: ItemType, id: string): string {
        return `${type}-${id}`;
    }

    getStats(): {
        totalRecords: number;
        totalAccesses: number;
        averageWeight: number;
        topDomains: { domain: string; count: number }[];
    } {
        const records = Array.from(this.records.values());
        const domainCounts = new Map<string, number>();

        for (const record of records) {
            const domain = this.extractDomain(record.url);
            if (domain) {
                domainCounts.set(domain, (domainCounts.get(domain) || 0) + 1);
            }
        }

        const topDomains = Array.from(domainCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([domain, count]) => ({ domain, count }));

        const totalAccesses = records.reduce((sum, r) => sum + r.accessCount, 0);
        const averageWeight = records.length > 0 
            ? records.reduce((sum, r) => sum + r.weight, 0) / records.length 
            : 0;

        return {
            totalRecords: records.length,
            totalAccesses,
            averageWeight,
            topDomains,
        };
    }
}

export { BehaviorEngine, BehaviorRecord, WeightConfig, FilterRule, UserPreferences };
