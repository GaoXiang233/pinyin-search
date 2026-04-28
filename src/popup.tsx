import React, { useEffect, useState, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import {
    ItemType,
    Type2SymbolMap,
    Type2ColorMap,
    ItemType2TextMap,
    DefaultResultsMaxNum,
    ItemTypes,
    log,
    extractDomain,
} from './common';
import { EnhancedSearchResult } from './unifiedSearchManager';

import './popup.css';

interface SearchResultItem {
    item: {
        type: ItemType;
        id: string;
        url: string;
        title: string;
        pinyin_title: string;
        initial_title: string;
        shuangpin_title: string;
    };
    score: number;
    behaviorScore: number;
    totalScore: number;
    matchType?: 'exact' | 'pinyin' | 'initial' | 'shuangpin' | 'fuzzy';
}

const Popup: React.FC = () => {
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [results, setResults] = useState<SearchResultItem[]>([]);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [showSettings, setShowSettings] = useState<boolean>(false);
    const [showDuplicates, setShowDuplicates] = useState<boolean>(false);
    const [showGroups, setShowGroups] = useState<boolean>(false);
    const [duplicates, setDuplicates] = useState<any[]>([]);
    const [groups, setGroups] = useState<any[]>([]);
    const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
    const [searchMode, setSearchMode] = useState<'all' | 'tabs' | 'bookmarks' | 'history' | 'downloads'>('all');
    const [stats, setStats] = useState<any>(null);
    const [showStats, setShowStats] = useState<boolean>(false);
    const [recentItems, setRecentItems] = useState<any[]>([]);

    const inputRef = useRef<HTMLInputElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        setIsDarkMode(prefersDark);
        
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const handler = (e: MediaQueryListEvent) => setIsDarkMode(e.matches);
        mediaQuery.addEventListener('change', handler);
        
        return () => mediaQuery.removeEventListener('change', handler);
    }, []);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', isDarkMode ? 'dark' : 'light');
    }, [isDarkMode]);

    useEffect(() => {
        loadRecentItems();
    }, []);

    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (showSettings || showDuplicates || showGroups) return;

            switch (e.key) {
                case 'ArrowDown':
                    e.preventDefault();
                    setSelectedIndex(prev => 
                        prev < results.length - 1 ? prev + 1 : prev
                    );
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    setSelectedIndex(prev => prev > 0 ? prev - 1 : prev);
                    break;
                case 'Enter':
                    e.preventDefault();
                    if (results[selectedIndex]) {
                        openResult(results[selectedIndex]);
                    }
                    break;
                case 'Escape':
                    window.close();
                    break;
            }
        };

        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [results, selectedIndex, showSettings, showDuplicates, showGroups]);

    useEffect(() => {
        if (selectedIndex >= 0 && resultsRef.current) {
            const items = resultsRef.current.querySelectorAll('.result-item');
            if (items[selectedIndex]) {
                items[selectedIndex].scrollIntoView({ block: 'nearest' });
            }
        }
    }, [selectedIndex]);

    const loadRecentItems = async () => {
        try {
            chrome.runtime.sendMessage({ type: 'GET_RECENT_ITEMS' }, (response) => {
                if (response?.data?.recent) {
                    setRecentItems(response.data.recent);
                }
            });
        } catch (error) {
            log('Failed to load recent items:', error);
        }
    };

    const performSearch = useCallback(async (query: string) => {
        if (!query.trim()) {
            setResults([]);
            setSelectedIndex(0);
            return;
        }

        try {
            const includeTypes = getSearchTypes();
            
            chrome.runtime.sendMessage(
                { 
                    type: 'SEARCH_WITH_OPTIONS',
                    data: {
                        query,
                        options: {
                            limit: DefaultResultsMaxNum,
                            includeTypes,
                        }
                    }
                },
                (response) => {
                    if (response?.data?.results) {
                        setResults(response.data.results);
                        setSelectedIndex(0);
                    }
                }
            );
        } catch (error) {
            log('Search failed:', error);
            setResults([]);
        }
    }, [searchMode]);

    const getSearchTypes = (): ItemType[] => {
        switch (searchMode) {
            case 'tabs':
                return [ItemType.Tab];
            case 'bookmarks':
                return [ItemType.Bookmark];
            case 'history':
                return [ItemType.History];
            case 'downloads':
                return [ItemType.Download];
            default:
                return ItemTypes;
        }
    };

    const debouncedSearch = useCallback(
        (query: string) => {
            const timer = setTimeout(() => performSearch(query), 100);
            return () => clearTimeout(timer);
        },
        [performSearch]
    );

    useEffect(() => {
        return debouncedSearch(searchTerm);
    }, [searchTerm, debouncedSearch]);

    const openResult = (result: SearchResultItem) => {
        const item = result.item;
        
        chrome.runtime.sendMessage({
            type: 'RECORD_ACCESS',
            data: {
                type: item.type,
                id: item.id,
                url: item.url,
                title: item.title,
            }
        });

        if (item.type === ItemType.Tab) {
            chrome.tabs.update(parseInt(item.id), { active: true });
        } else {
            chrome.tabs.create({ url: item.url });
        }

        window.close();
    };

    const openResultInNewTab = (result: SearchResultItem, e: React.MouseEvent) => {
        e.stopPropagation();
        chrome.tabs.create({ url: result.item.url, active: false });
    };

    const loadDuplicates = async () => {
        chrome.runtime.sendMessage({ type: 'GET_DUPLICATE_TABS' }, (response) => {
            if (response?.data?.duplicates) {
                setDuplicates(response.data.duplicates);
                setShowDuplicates(true);
                setShowSettings(false);
                setShowGroups(false);
            }
        });
    };

    const closeDuplicates = async () => {
        chrome.runtime.sendMessage({ type: 'CLOSE_DUPLICATE_TABS' }, (response) => {
            if (response?.data?.closedCount !== undefined) {
                alert(`已关闭 ${response.data.closedCount} 个重复标签页`);
                setShowDuplicates(false);
            }
        });
    };

    const loadGroups = async () => {
        chrome.runtime.sendMessage({ type: 'GET_TAB_GROUPS' }, (response) => {
            if (response?.data?.groups) {
                setGroups(response.data.groups);
                setShowGroups(true);
                setShowSettings(false);
                setShowDuplicates(false);
            }
        });
    };

    const loadStats = async () => {
        chrome.runtime.sendMessage({ type: 'GET_STATS' }, (response) => {
            if (response?.data?.stats) {
                setStats(response.data.stats);
                setShowStats(true);
                setShowSettings(false);
            }
        });
    };

    const closeTabs = async (tabIds: number[]) => {
        chrome.runtime.sendMessage({
            type: 'CLOSE_TABS',
            data: { tabIds }
        }, () => {
            loadGroups();
        });
    };

    const getTypeIcon = (type: ItemType): string => {
        return Type2SymbolMap.get(type) || '📄';
    };

    const getTypeColor = (type: ItemType): string => {
        return Type2ColorMap.get(type) || '#6b7280';
    };

    const getTypeName = (type: ItemType): string => {
        return ItemType2TextMap.get(type) || '未知';
    };

    const getMatchTypeLabel = (matchType?: string): string => {
        const labels: Record<string, string> = {
            exact: '精确匹配',
            pinyin: '拼音匹配',
            initial: '首字母',
            shuangpin: '双拼',
            fuzzy: '模糊匹配',
        };
        return labels[matchType || ''] || '匹配';
    };

    const renderSearchModeTabs = () => (
        <div className="mode-tabs">
            {[
                { key: 'all', label: '全部' },
                { key: 'tabs', label: '标签' },
                { key: 'bookmarks', label: '书签' },
                { key: 'history', label: '历史' },
                { key: 'downloads', label: '下载' },
            ].map(({ key, label }) => (
                <button
                    key={key}
                    className={`mode-tab ${searchMode === key ? 'active' : ''}`}
                    onClick={() => {
                        setSearchMode(key as any);
                        inputRef.current?.focus();
                    }}
                >
                    {label}
                </button>
            ))}
        </div>
    );

    const renderResultItem = (result: SearchResultItem, index: number) => {
        const item = result.item;
        const domain = extractDomain(item.url);
        const isSelected = index === selectedIndex;

        return (
            <div
                key={`${item.type}-${item.id}`}
                className={`result-item ${isSelected ? 'selected' : ''}`}
                onClick={() => openResult(result)}
                onMouseEnter={() => setSelectedIndex(index)}
            >
                <div
                    className="result-icon"
                    style={{ backgroundColor: getTypeColor(item.type) }}
                >
                    {getTypeIcon(item.type)}
                </div>
                
                <div className="result-content">
                    <div className="result-title">
                        {item.title || domain || item.url}
                        {result.matchType && (
                            <span className="match-badge">{getMatchTypeLabel(result.matchType)}</span>
                        )}
                    </div>
                    <div className="result-url">{item.url}</div>
                </div>

                <div className="result-meta">
                    <span className="type-badge">{getTypeName(item.type)}</span>
                    {result.behaviorScore > 0 && (
                        <span className="score-badge">★ {Math.round(result.behaviorScore)}</span>
                    )}
                </div>

                <button
                    className="new-tab-btn"
                    onClick={(e) => openResultInNewTab(result, e)}
                    title="在新标签页打开"
                >
                    +
                </button>
            </div>
        );
    };

    const renderRecentItems = () => {
        if (searchTerm || recentItems.length === 0) return null;

        return (
            <div className="recent-section">
                <div className="section-title">最近访问</div>
                {recentItems.slice(0, 5).map((item, index) => (
                    <div
                        key={item.id}
                        className={`result-item ${index === selectedIndex && results.length === 0 ? 'selected' : ''}`}
                        onClick={() => {
                            if (item.type === ItemType.Tab) {
                                chrome.tabs.update(parseInt(item.id), { active: true });
                            } else {
                                chrome.tabs.create({ url: item.url });
                            }
                            window.close();
                        }}
                    >
                        <div
                            className="result-icon"
                            style={{ backgroundColor: getTypeColor(item.type) }}
                        >
                            {getTypeIcon(item.type)}
                        </div>
                        <div className="result-content">
                            <div className="result-title">{item.title}</div>
                            <div className="result-url">{item.url}</div>
                        </div>
                        <span className="score-badge">★ {Math.round(item.weight)}</span>
                    </div>
                ))}
            </div>
        );
    };

    const renderDuplicatesPanel = () => {
        if (!showDuplicates) return null;

        return (
            <div className="panel">
                <div className="panel-header">
                    <span className="panel-title">重复标签页 ({duplicates.length})</span>
                    <div className="panel-actions">
                        <button className="btn btn-primary" onClick={closeDuplicates}>
                            关闭全部重复
                        </button>
                        <button className="btn" onClick={() => setShowDuplicates(false)}>
                            返回
                        </button>
                    </div>
                </div>
                <div className="panel-content">
                    {duplicates.length === 0 ? (
                        <div className="empty-state">没有找到重复标签页</div>
                    ) : (
                        duplicates.map((group, index) => (
                            <div key={index} className="duplicate-group">
                                <div className="duplicate-header">
                                    <span className="duplicate-url">{extractDomain(group.url)}</span>
                                    <span className="duplicate-count">{group.tabs.length} 个标签</span>
                                </div>
                                <div className="duplicate-tabs">
                                    {group.tabs.map((tab: any, tabIndex: number) => (
                                        <div key={tabIndex} className="duplicate-tab">
                                            <div className="tab-title">{tab.title}</div>
                                            <button
                                                className="close-tab-btn"
                                                onClick={() => closeTabs([tab.id])}
                                            >
                                                ×
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        );
    };

    const renderGroupsPanel = () => {
        if (!showGroups) return null;

        return (
            <div className="panel">
                <div className="panel-header">
                    <span className="panel-title">标签分组</span>
                    <button className="btn" onClick={() => setShowGroups(false)}>
                        返回
                    </button>
                </div>
                <div className="panel-content">
                    {groups.map((group, index) => (
                        <div key={index} className="group-item">
                            <div className="group-header">
                                <span className="group-name">{group.name}</span>
                                <span className="group-count">{group.tabs.length} 个标签</span>
                            </div>
                            <div className="group-tabs">
                                {group.tabs.slice(0, 3).map((tab: any, tabIndex: number) => (
                                    <div key={tabIndex} className="group-tab">
                                        <div className="tab-title truncate">{tab.title}</div>
                                    </div>
                                ))}
                                {group.tabs.length > 3 && (
                                    <span className="more-tabs">+{group.tabs.length - 3}</span>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        );
    };

    const renderSettingsPanel = () => {
        if (!showSettings) return null;

        return (
            <div className="panel">
                <div className="panel-header">
                    <span className="panel-title">设置</span>
                    <button className="btn" onClick={() => setShowSettings(false)}>
                        返回
                    </button>
                </div>
                <div className="panel-content">
                    <div className="setting-item">
                        <label className="setting-label">深色模式</label>
                        <div className="toggle-switch" onClick={() => setIsDarkMode(!isDarkMode)}>
                            <div className={`toggle-knob ${isDarkMode ? 'active' : ''}`}></div>
                        </div>
                    </div>
                    
                    <div className="setting-item">
                        <button className="btn btn-full" onClick={loadDuplicates}>
                            🔍 查找重复标签页
                        </button>
                    </div>
                    
                    <div className="setting-item">
                        <button className="btn btn-full" onClick={loadGroups}>
                            📁 标签分组
                        </button>
                    </div>
                    
                    <div className="setting-item">
                        <button className="btn btn-full" onClick={loadStats}>
                            📊 统计信息
                        </button>
                    </div>
                    
                    <div className="setting-item">
                        <button 
                            className="btn btn-full btn-danger"
                            onClick={() => {
                                chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
                                alert('缓存已清除');
                            }}
                        >
                            🗑️ 清除缓存
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    const renderStatsPanel = () => {
        if (!showStats || !stats) return null;

        return (
            <div className="panel">
                <div className="panel-header">
                    <span className="panel-title">统计信息</span>
                    <button className="btn" onClick={() => setShowStats(false)}>
                        返回
                    </button>
                </div>
                <div className="panel-content">
                    <div className="stat-card">
                        <div className="stat-value">{stats.totalItems}</div>
                        <div className="stat-label">索引项目</div>
                    </div>
                    
                    {stats.behaviorStats && (
                        <>
                            <div className="stat-card">
                                <div className="stat-value">{stats.behaviorStats.totalRecords}</div>
                                <div className="stat-label">行为记录</div>
                            </div>
                            <div className="stat-card">
                                <div className="stat-value">{stats.behaviorStats.totalAccesses}</div>
                                <div className="stat-label">总访问次数</div>
                            </div>
                            <div className="stat-card">
                                <div className="stat-value">{Math.round(stats.behaviorStats.averageWeight)}</div>
                                <div className="stat-label">平均权重</div>
                            </div>
                        </>
                    )}
                    
                    {stats.cacheStats && (
                        <div className="cache-info">
                            <div className="cache-row">
                                <span>命中率</span>
                                <span>
                                    {stats.cacheStats.hitCount + stats.cacheStats.missCount > 0
                                        ? Math.round(
                                              (stats.cacheStats.hitCount /
                                                  (stats.cacheStats.hitCount + stats.cacheStats.missCount)) *
                                                  100
                                          )
                                        : 0}%
                                </span>
                            </div>
                            <div className="cache-row">
                                <span>缓存大小</span>
                                <span>{stats.cacheStats.size}</span>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const shouldShowResults = !showSettings && !showDuplicates && !showGroups && !showStats;

    return (
        <div className={`popup-container ${isDarkMode ? 'dark' : ''}`}>
            <div className="search-header">
                <div className="search-input-wrapper">
                    <span className="search-icon">🔍</span>
                    <input
                        ref={inputRef}
                        type="text"
                        className="search-input"
                        placeholder="输入拼音或关键词搜索..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        autoFocus
                    />
                    {searchTerm && (
                        <button
                            className="clear-btn"
                            onClick={() => {
                                setSearchTerm('');
                                inputRef.current?.focus();
                            }}
                        >
                            ×
                        </button>
                    )}
                </div>

                <div className="header-actions">
                    <button
                        className="icon-btn"
                        onClick={loadDuplicates}
                        title="查找重复标签"
                    >
                        🔄
                    </button>
                    <button
                        className="icon-btn"
                        onClick={loadStats}
                        title="统计信息"
                    >
                        📊
                    </button>
                    <button
                        className="icon-btn"
                        onClick={() => setShowSettings(true)}
                        title="设置"
                    >
                        ⚙️
                    </button>
                </div>
            </div>

            {shouldShowResults && renderSearchModeTabs()}

            <div className="content-area" ref={resultsRef}>
                {renderRecentItems()}

                {shouldShowResults && results.length > 0 && (
                    <div className="results-section">
                        {searchTerm && <div className="section-title">搜索结果 ({results.length})</div>}
                        {results.map((result, index) => renderResultItem(result, index))}
                    </div>
                )}

                {shouldShowResults && searchTerm && results.length === 0 && (
                    <div className="empty-state">
                        <div className="empty-icon">🔍</div>
                        <div className="empty-text">未找到匹配结果</div>
                        <div className="empty-hint">尝试使用拼音、首字母或英文关键词</div>
                    </div>
                )}

                {renderDuplicatesPanel()}
                {renderGroupsPanel()}
                {renderSettingsPanel()}
                {renderStatsPanel()}
            </div>

            <div className="footer-hint">
                <span>↑↓ 选择 | Enter 打开 | Ctrl+Enter 新标签 | Esc 关闭</span>
            </div>
        </div>
    );
};

const root = createRoot(document.getElementById('root')!);

root.render(
    <React.StrictMode>
        <Popup />
    </React.StrictMode>
);
