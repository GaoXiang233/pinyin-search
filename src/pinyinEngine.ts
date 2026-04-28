
import { pinyin } from 'pinyin-pro';

interface PinyinPart {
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

interface FuzzyMatchRule {
    pattern: RegExp;
    replacement: string;
    description: string;
}

interface PinyinVariants {
    fullPinyin: string;
    initials: string;
    shuangpin: string;
    fuzzyVariants: string[];
}

const pinyin2char = new Map<string, string>([
    ['iu', 'q'], ['ei', 'w'], ['uan', 'r'], ['un', 'y'],
    ['sh', 'u'], ['ch', 'i'], ['uo', 'o'], ['ie', 'p'],
    ['ong', 's'], ['iong', 's'], ['ai', 'd'], ['en', 'f'],
    ['eng', 'g'], ['ang', 'h'], ['an', 'j'], ['ing', 'k'],
    ['uai', 'k'], ['iang', 'l'], ['uang', 'l'], ['ou', 'z'],
    ['ia', 'x'], ['ua', 'x'], ['ao', 'c'], ['zh', 'v'],
    ['ui', 'v'], ['in', 'b'], ['iao', 'n'], ['ian', 'm'],
]);

const fuzzyMatchRules: FuzzyMatchRule[] = [
    { pattern: /zh/g, replacement: 'z', description: 'zh -> z' },
    { pattern: /ch/g, replacement: 'c', description: 'ch -> c' },
    { pattern: /sh/g, replacement: 's', description: 'sh -> s' },
    { pattern: /z/g, replacement: 'zh', description: 'z -> zh' },
    { pattern: /c/g, replacement: 'ch', description: 'c -> ch' },
    { pattern: /s/g, replacement: 'sh', description: 's -> sh' },
    { pattern: /ang/g, replacement: 'an', description: 'ang -> an' },
    { pattern: /eng/g, replacement: 'en', description: 'eng -> en' },
    { pattern: /ing/g, replacement: 'in', description: 'ing -> in' },
    { pattern: /an/g, replacement: 'ang', description: 'an -> ang' },
    { pattern: /en/g, replacement: 'eng', description: 'en -> eng' },
    { pattern: /in/g, replacement: 'ing', description: 'in -> ing' },
    { pattern: /iang/g, replacement: 'ang', description: 'iang -> ang' },
    { pattern: /uang/g, replacement: 'ang', description: 'uang -> ang' },
    { pattern: /iong/g, replacement: 'ong', description: 'iong -> ong' },
];

const commonTypos: Map<string, string[]> = new Map([
    ['我', ['哦', '握', '卧', '硪']],
    ['你', ['尼', '拟', '妮', '呢']],
    ['他', ['它', '她', '塔', '塌']],
    ['的', ['得', '地', '德', '底']],
    ['是', ['时', '事', '世', '市']],
    ['有', ['又', '右', '友', '由']],
    ['不', ['部', '步', '布', '补']],
    ['这', ['着', '者', '折', '哲']],
    ['那', ['哪', '呐', '纳', '钠']],
    ['和', ['合', '河', '何', '核']],
    ['就', ['旧', '救', '舅', '究']],
    ['都', ['斗', '豆', '逗', '痘']],
    ['一', ['以', '已', '意', '义']],
    ['上', ['商', '尚', '伤', '赏']],
    ['下', ['夏', '吓', '虾', '瞎']],
]);

class PinyinEngine {
    private fuzzyRules: FuzzyMatchRule[];
    private enableFuzzy: boolean;
    private enableTypos: boolean;

    constructor(enableFuzzy: boolean = true, enableTypos: boolean = true) {
        this.fuzzyRules = fuzzyMatchRules;
        this.enableFuzzy = enableFuzzy;
        this.enableTypos = enableTypos;
    }

    parseText(text: string): PinyinPart[] {
        return pinyin(text, { type: 'all', toneType: 'none', nonZh: 'consecutive' }) as PinyinPart[];
    }

    getPinyinVariants(text: string): PinyinVariants {
        const parts = this.parseText(text);
        const fullPinyin = this.buildFullPinyin(parts);
        const initials = this.buildInitials(parts);
        const shuangpin = this.buildShuangpin(parts);
        
        const fuzzyVariants: string[] = [];
        if (this.enableFuzzy) {
            fuzzyVariants.push(...this.generateFuzzyVariants(fullPinyin));
            fuzzyVariants.push(...this.generateFuzzyVariants(initials));
        }

        return {
            fullPinyin,
            initials,
            shuangpin,
            fuzzyVariants: [...new Set(fuzzyVariants)],
        };
    }

    buildFullPinyin(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) {
                s += p.pinyin;
            } else {
                s += p.origin;
            }
        }
        return s.toLowerCase();
    }

    buildInitials(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) {
                s += p.first;
            } else {
                s += p.origin.charAt(0);
            }
        }
        return s.toLowerCase();
    }

    buildShuangpin(parts: PinyinPart[]): string {
        if (!parts) return '';
        let s = '';
        for (const p of parts) {
            if (p.isZh) {
                s += this.toShuangpin(p.initial, p.final);
            } else {
                s += p.origin;
            }
        }
        return s.toLowerCase();
    }

    private toShuangpin(initial: string, final: string): string {
        const initialKey = this.pinyin2charLookup(initial);
        const finalKey = this.pinyin2charLookup(final);
        return initialKey + finalKey;
    }

    private pinyin2charLookup(s: string): string {
        if (s.length === 1 || !pinyin2char.has(s)) return s;
        return pinyin2char.get(s)!;
    }

    private generateFuzzyVariants(pinyinStr: string): string[] {
        const variants: string[] = [];
        
        for (const rule of this.fuzzyRules) {
            if (rule.pattern.test(pinyinStr)) {
                const variant = pinyinStr.replace(rule.pattern, rule.replacement);
                if (variant !== pinyinStr) {
                    variants.push(variant);
                }
            }
        }

        return variants;
    }

    generateTypoVariants(text: string): string[] {
        if (!this.enableTypos) return [];

        const variants: string[] = [];
        const chars = text.split('');

        for (let i = 0; i < chars.length; i++) {
            const char = chars[i];
            const typos = commonTypos.get(char);
            
            if (typos) {
                for (const typo of typos) {
                    const variant = [...chars];
                    variant[i] = typo;
                    variants.push(variant.join(''));
                }
            }
        }

        return [...new Set(variants)];
    }

    match(query: string, target: string, targetPinyin: PinyinVariants): { matched: boolean; score: number } {
        const queryLower = query.toLowerCase();
        const targetLower = target.toLowerCase();

        if (targetLower.includes(queryLower)) {
            return { matched: true, score: 100 };
        }

        if (targetPinyin.fullPinyin.includes(queryLower)) {
            return { matched: true, score: 90 };
        }

        if (targetPinyin.initials.includes(queryLower)) {
            return { matched: true, score: 85 };
        }

        if (targetPinyin.shuangpin.includes(queryLower)) {
            return { matched: true, score: 80 };
        }

        for (const variant of targetPinyin.fuzzyVariants) {
            if (variant.includes(queryLower)) {
                return { matched: true, score: 70 };
            }
        }

        if (this.partialMatch(queryLower, targetPinyin.fullPinyin)) {
            return { matched: true, score: 60 };
        }

        if (this.partialMatch(queryLower, targetPinyin.initials)) {
            return { matched: true, score: 55 };
        }

        return { matched: false, score: 0 };
    }

    private partialMatch(query: string, target: string): boolean {
        if (query.length < 2) return false;
        
        let queryIndex = 0;
        let targetIndex = 0;

        while (queryIndex < query.length && targetIndex < target.length) {
            if (query[queryIndex] === target[targetIndex]) {
                queryIndex++;
            }
            targetIndex++;
        }

        return queryIndex === query.length;
    }

    tokenize(text: string): string[] {
        const tokens: string[] = [];
        const parts = this.parseText(text);
        
        let currentZh = '';
        let currentNonZh = '';

        for (const part of parts) {
            if (part.isZh) {
                if (currentNonZh) {
                    tokens.push(...this.splitNonZh(currentNonZh));
                    currentNonZh = '';
                }
                currentZh += part.origin;
            } else {
                if (currentZh) {
                    tokens.push(currentZh);
                    currentZh = '';
                }
                currentNonZh += part.origin;
            }
        }

        if (currentZh) tokens.push(currentZh);
        if (currentNonZh) tokens.push(...this.splitNonZh(currentNonZh));

        return tokens.filter(t => t.trim().length > 0);
    }

    private splitNonZh(text: string): string[] {
        const words = text.match(/[a-zA-Z]+|[0-9]+|[^a-zA-Z0-9\s]+/g) || [];
        return words;
    }

    extractIntention(query: string): { type: 'navigate' | 'search' | 'command'; keywords: string[] } {
        const tokens = this.tokenize(query);
        const lowerQuery = query.toLowerCase();

        const commandPatterns = [
            { pattern: /^开|打开|启动|go\s+to|navigate/i, type: 'navigate' as const },
            { pattern: /^找|搜索|查找|search|find/i, type: 'search' as const },
            { pattern: /^关|关闭|close|exit/i, type: 'command' as const },
        ];

        for (const cp of commandPatterns) {
            if (cp.pattern.test(lowerQuery)) {
                const keywords = tokens.slice(1);
                return { type: cp.type, keywords };
            }
        }

        return { type: 'search', keywords: tokens };
    }

    setFuzzyMatching(enabled: boolean): void {
        this.enableFuzzy = enabled;
    }

    setTypoCorrection(enabled: boolean): void {
        this.enableTypos = enabled;
    }
}

export { PinyinEngine, PinyinPart, PinyinVariants, FuzzyMatchRule };
