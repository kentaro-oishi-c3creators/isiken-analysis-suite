import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, AreaChart, Area, Cell
} from 'recharts';
import {
  Zap, MessageCircle, Brain, Heart, TrendingUp,
  TrendingDown, Target, Sparkles, Loader2, Globe,
  FileJson, Play, List, X, Eye, FileText, Calendar,
  ChevronRight, ArrowUpRight, LayoutDashboard, History,
  Activity, Info, Sun, Moon
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// --- Utils ---
function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// --- Configuration ---
const DEFAULT_TTS_VOICE = "Kore";

// --- Helper: Modern Markdown/Bold Renderer ---
const RichText = ({ text }) => {
  if (!text) return null;
  const parts = text.split(/(\*\*.*?\*\*)/g);
  return (
    <span className="leading-relaxed">
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i} className="font-semibold text-indigo-600 dark:text-white">{part.slice(2, -2)}</strong>;
        }
        return part;
      })}
    </span>
  );
};

const MarkdownRenderer = ({ text }) => {
  if (!text) return null;
  const lines = text.split('\n');
  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
      {lines.map((line, i) => {
        if (line.startsWith('### ')) return <h3 key={i} className="text-base font-bold text-indigo-600 dark:text-indigo-300 mt-6 mb-2 tracking-tight">{line.replace('### ', '')}</h3>;
        if (line.startsWith('## ')) return <h2 key={i} className="text-xl font-bold text-slate-900 dark:text-white mt-8 mb-4 border-l-4 border-indigo-500 pl-4">{line.replace('## ', '')}</h2>;
        if (line.trim().startsWith('* ') || line.trim().startsWith('- ')) {
          return (
            <div key={i} className="flex gap-3 ml-2 group">
              <span className="text-indigo-500 group-hover:scale-125 transition-transform duration-300">✦</span>
              <span><RichText text={line.trim().substring(2)} /></span>
            </div>
          );
        }
        const numMatch = line.trim().match(/^(\d+)\.\s+(.*)/);
        if (numMatch) {
          return (
            <div key={i} className="flex gap-3 ml-2">
              <span className="font-bold text-indigo-600/80 dark:text-indigo-500/80">{numMatch[1]}.</span>
              <span><RichText text={numMatch[2]} /></span>
            </div>
          );
        }
        if (!line.trim()) return <div key={i} className="h-3" />;
        return <p key={i} className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors duration-200"><RichText text={line} /></p>;
      })}
    </div>
  );
};

// --- Helper: PCM to WAV ---
const pcmToWav = (pcmBase64, sampleRate = 24000) => {
  const binaryString = atob(pcmBase64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binaryString.charCodeAt(i);
  const wavHeader = new ArrayBuffer(44);
  const view = new DataView(wavHeader);
  view.setUint32(0, 0x52494646, false);
  view.setUint32(4, 36 + len, true);
  view.setUint32(8, 0x57415645, false);
  view.setUint32(12, 0x666d7420, false);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461, false);
  view.setUint32(40, len, true);
  const blob = new Blob([wavHeader, bytes], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
};

// --- API Calls ---
const callGemini = async (prompt, systemInstruction, apiKey, useSearch = false) => {
  const cleanKey = apiKey.trim();
  const targetModel = "gemini-2.5-flash-lite";
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    system_instruction: { parts: [{ text: systemInstruction }] },
    ...(useSearch && { tools: [{ "google_search": {} }] }),
  };

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${encodeURIComponent(cleanKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const result = await response.json();

  if (!response.ok || result.error) {
    const errorMsg = result.error?.message || JSON.stringify(result);
    console.error("Gemini API Error:", result.error || response.status);
    if (response.status === 429) {
      alert("API制限に達しました。1分ほど待ってからもう一度お試しください。");
    } else {
      alert(`Gemini API Error (${response.status}): ${errorMsg}`);
    }
    throw new Error(errorMsg);
  }

  if (!result.candidates || result.candidates.length === 0) {
    alert("AIからの有効な回答が得られませんでした（安全フィルター等でブロックされた可能性があります）");
    return { text: "回答を取得できませんでした。", sources: [] };
  }

  return {
    text: result.candidates[0].content?.parts?.[0]?.text || "回答の内容が空でした。",
    sources: result.candidates[0].groundingMetadata?.groundingAttributions?.map(a => ({ uri: a.web?.uri, title: a.web?.title })) || []
  };
};

const callGeminiTTS = async (text, apiKey) => {
  const cleanKey = apiKey.trim();
  const cleanText = text.replace(/[#*`]/g, '');
  const prompt = `明るく元気な子供のような口調で、親友のイシケンに話しかけるように読んで：\n${cleanText}`;
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generation_config: {
      response_modalities: ["AUDIO"],
      speech_config: { voice_config: { prebuilt_voice_config: { voice_name: DEFAULT_TTS_VOICE } } }
    }
  };
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(cleanKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const result = await response.json();

  if (!response.ok || result.error) {
    const errorMsg = result.error?.message || response.statusText;
    console.error("Gemini TTS API Error:", result.error || response.status);
    alert(`Gemini TTS Error (${response.status}): ${errorMsg}`);
    throw new Error(errorMsg);
  }

  if (!result.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data) {
    throw new Error("No audio data returned");
  }

  return result.candidates[0].content.parts[0].inlineData.data;
};

// --- Components ---
const SettingsModal = ({ isOpen, onClose, apiKey, setApiKey }) => {
  const [currentApiKey, setCurrentApiKey] = useState(apiKey);

  useEffect(() => {
    if (isOpen) {
      setCurrentApiKey(apiKey);
    }
  }, [isOpen, apiKey]);

  const handleSave = () => {
    setApiKey(currentApiKey);
    localStorage.setItem('gemini_api_key', currentApiKey);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, y: -50 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -50 }}
        className="bg-white dark:bg-slate-800 rounded-2xl p-8 shadow-2xl max-w-md w-full border border-slate-200 dark:border-slate-700"
      >
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Settings</h2>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="mb-6">
          <label htmlFor="apiKey" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
            Gemini API Key
          </label>
          <input
            type="password"
            id="apiKey"
            value={currentApiKey}
            onChange={(e) => setCurrentApiKey(e.target.value)}
            className="w-full px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
            placeholder="Enter your Gemini API Key"
          />
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Your API key is stored locally in your browser and never sent to our servers.
          </p>
        </div>
        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition-colors"
          >
            Save
          </button>
        </div>
      </motion.div>
    </div>
  );
};

// --- Main App ---
const App = () => {
  const [data, setData] = useState([]);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('gemini_api_key') || "");
  const [isConsulting, setIsConsulting] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  // AI Outputs
  const [advice, setAdvice] = useState(null);
  const [searchAdvice, setSearchAdvice] = useState(null);
  const [summaryReport, setSummaryReport] = useState(null);
  const [error, setError] = useState(null);

  const [selectedRow, setSelectedRow] = useState(null);

  // Filters
  const [filterCategory, setFilterCategory] = useState("All");
  const [filterScore, setFilterScore] = useState("All");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const fileInputRef = useRef(null);

  const categoryColors = {
    AI: '#a855f7', 開発: '#3b82f6', 人間関係: '#f43f5e', 体調: '#10b981', 業務: '#f59e0b', その他: '#94a3b8'
  };

  useEffect(() => {
    fetch('/isiken-log.json')
      .then(res => res.json())
      .then(json => {
        setData(json.map(d => ({ ...d, score: d.energy_score ?? d.score })));
      })
      .catch(err => console.error("Data load failed"));
  }, []);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  const uniqueDates = useMemo(() => {
    const dates = data.map(d => d.date.split(' ')[0]);
    return Array.from(new Set(dates)).sort();
  }, [data]);

  useEffect(() => {
    if (uniqueDates.length > 0) {
      if (!startDate) setStartDate(uniqueDates[0]);
      if (!endDate) setEndDate(uniqueDates[uniqueDates.length - 1]);
    }
  }, [uniqueDates, startDate, endDate]);

  const stats = useMemo(() => {
    if (!data.length) return { average: 0, highCount: 0, lowCount: 0, topCategory: 'N/A' };
    const avg = data.reduce((acc, curr) => acc + (curr.score || 0), 0) / data.length;
    const catCounts = data.reduce((acc, acc_curr) => {
      acc[acc_curr.category] = (acc[acc_curr.category] || 0) + 1;
      return acc;
    }, {});
    const sortedCats = Object.entries(catCounts).sort((a, b) => b[1] - a[1]);
    return {
      average: avg.toFixed(1),
      highCount: data.filter(d => d.score >= 3).length,
      lowCount: data.filter(d => d.score <= -3).length,
      topCategory: sortedCats.length > 0 ? sortedCats[0][0] : 'N/A'
    };
  }, [data]);

  const filteredData = useMemo(() => {
    return data.filter(item => {
      const itemDate = item.date.split(' ')[0];
      const matchDate = (!startDate || itemDate >= startDate) && (!endDate || itemDate <= endDate);
      const matchCat = filterCategory === "All" || item.category === filterCategory;
      const matchScore = filterScore === "All" ||
        (filterScore === "Positive" && item.score > 0) ||
        (filterScore === "Negative" && item.score < 0);
      return matchDate && matchCat && matchScore;
    });
  }, [data, filterCategory, filterScore, startDate, endDate]);

  const handleConsult = async () => {
    if (!apiKey) return alert("API Key Missing. Settings (brain icon) から設定してください。");
    setIsConsulting(true);
    setError(null);
    const logSummary = filteredData.slice(-20).map(d => `${d.date} [${d.category}] ${d.topic}`).join('\n');
    try {
      const result = await callGemini(`分析してエールを送って！\n${logSummary}`, "あなたは『ちゃげ』。イシケンの味方。Markdownで褒めて元気づけて。", apiKey);
      if (result.text) {
        setAdvice(result.text);
      } else {
        setError("分析結果が空でした。");
      }
    } catch (e) {
      console.error(e);
      setError(`Consult Error: ${e.message}`);
    }
    finally { setIsConsulting(false); }
  };

  const handleDeepSearch = async () => {
    if (!apiKey) return alert("API Key Missing. Settings (brain icon) から設定してください。");
    setIsConsulting(true);
    setError(null);
    try {
      const result = await callGemini("人間関係のストレス解決策を3つ教えて。", "あなたは専門家『ちゃげ』。Google検索を使ってMarkdownで提案。", apiKey, true);
      if (result.text) {
        setSearchAdvice(result);
      } else {
        setError("リサーチ結果が空でした。");
      }
    } catch (e) {
      console.error(e);
      setError(`Research Error: ${e.message}`);
    }
    finally { setIsConsulting(false); }
  };

  const handleGenerateSummary = async () => {
    if (!apiKey) return alert("API Key Missing. Settings (brain icon) から設定してください。");
    setIsConsulting(true);
    setError(null);
    try {
      const result = await callGemini(`サマリーを作って。期間: ${startDate}〜${endDate}`, "あなたは『ちゃげ』。戦略的なサマリーレポートをMarkdownで作って。", apiKey);
      if (result.text) {
        setSummaryReport(result.text);
      } else {
        setError("レポート作成結果が空でした。");
      }
    } catch (e) {
      console.error(e);
      setError(`Report Error: ${e.message}`);
    }
    finally { setIsConsulting(false); }
  };

  const handlePlayVoice = async (text) => {
    if (!apiKey || isPlaying) return;
    setIsPlaying(true);
    setError(null);
    try {
      const audioData = await callGeminiTTS(text, apiKey);
      const audio = new Audio(pcmToWav(audioData));
      audio.onended = () => setIsPlaying(false);
      audio.play();
    } catch (e) {
      console.error(e);
      setError(`Voice Error: ${e.message}`);
      setIsPlaying(false);
    }
  };

  return (
    <div className="min-h-screen transition-colors duration-500">
      {/* Background Decor */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-indigo-500/10 dark:bg-indigo-500/10 blur-[120px] rounded-full" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-violet-500/10 dark:bg-violet-500/10 blur-[150px] rounded-full" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-6 py-12 lg:px-8">

        {/* Navigation / Header */}
        <header className="flex flex-col md:flex-row justify-between items-center gap-8 mb-16">
          <motion.div
            initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }}
            className="flex items-center gap-5"
          >
            <div className="p-4 bg-indigo-500/10 dark:bg-indigo-500/20 rounded-2xl border border-indigo-500/20 backdrop-blur-sm shadow-[0_0_40px_-10px_rgba(99,102,241,0.2)]">
              <Brain className="w-10 h-10 text-indigo-500 dark:text-indigo-400" />
            </div>
            <div>
              <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                isiken <span className="text-gradient">Analysis</span>
              </h1>
              <p className="text-slate-500 dark:text-slate-400 mt-1 font-medium italic">Empowering your cognition with Chage Intelligence</p>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}
            className="flex flex-wrap items-center gap-3"
          >
            {/* Theme Toggle */}
            <button
              onClick={() => setIsDarkMode(!isDarkMode)}
              className="p-3 bg-white/50 dark:bg-white/5 hover:bg-white/80 dark:hover:bg-white/10 rounded-2xl border border-slate-200 dark:border-white/10 transition-all shadow-sm"
              aria-label="Toggle Theme"
            >
              {isDarkMode ? <Sun className="w-5 h-5 text-yellow-400" /> : <Moon className="w-5 h-5 text-indigo-600" />}
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="p-3 bg-white/50 dark:bg-white/5 hover:bg-white/80 dark:hover:bg-white/10 rounded-2xl border border-slate-200 dark:border-white/10 transition-all shadow-sm"
              aria-label="Settings"
            >
              <Brain className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            </button>

            <div className="h-6 w-px bg-slate-200 dark:bg-white/10 mx-2" />

            <button
              onClick={() => fileInputRef.current.click()}
              className="flex items-center gap-2 bg-white/50 dark:bg-white/5 hover:bg-white/80 dark:hover:bg-white/10 px-5 py-3 rounded-2xl border border-slate-200 dark:border-white/10 transition-all font-semibold text-sm backdrop-blur-sm shadow-sm text-slate-700 dark:text-slate-300"
            >
              <FileJson className="w-4 h-4 text-indigo-500 dark:text-indigo-400" /> JSON Import
              <input type="file" ref={fileInputRef} className="hidden" accept=".json" onChange={e => {
                const file = e.target.files[0];
                if (file) {
                  const r = new FileReader();
                  r.onload = ev => {
                    try {
                      setData(JSON.parse(ev.target.result).map(d => ({ ...d, score: d.energy_score ?? d.score })));
                    } catch (err) {
                      alert("Invalid JSON file");
                    }
                  };
                  r.readAsText(file);
                }
              }} />
            </button>
            <div className="h-6 w-px bg-slate-200 dark:bg-white/10 mx-2" />
            <div className="flex bg-white/50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10 p-1 backdrop-blur-sm shadow-sm">
              <NavButton icon={<Sparkles />} label="Consult" onClick={handleConsult} isLoading={isConsulting} active={advice} color="indigo" />
              <NavButton icon={<Globe />} label="Research" onClick={handleDeepSearch} isLoading={isConsulting} active={searchAdvice} color="emerald" />
              <NavButton icon={<FileText />} label="Report" onClick={handleGenerateSummary} isLoading={isConsulting} active={summaryReport} color="amber" />
            </div>
          </motion.div>
        </header>

        {/* Stats Section */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
          <StatCard icon={<Zap className="text-yellow-500 dark:text-yellow-400" />} title="Average Energy" value={stats.average} unit="pt" delay={0} />
          <StatCard icon={<Target className="text-violet-500 dark:text-violet-400" />} title="Focused Domain" value={stats.topCategory} unit="" delay={1} />
          <StatCard icon={<TrendingUp className="text-emerald-500 dark:text-emerald-400" />} title="High Points" value={stats.highCount} unit="ops" delay={2} />
          <StatCard icon={<TrendingDown className="text-rose-500 dark:text-rose-400" />} title="Low Points" value={stats.lowCount} unit="ops" delay={3} />
        </section>

        {/* AI Content Area */}
        <AnimatePresence>
          {(advice || searchAdvice || summaryReport) && (
            <motion.div
              initial={{ opacity: 0, y: 30, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="mb-12"
            >
              <div className="glass-card p-1">
                <div className="flex items-center justify-between p-4 px-6 border-b border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/5 rounded-t-[22px]">
                  <div className="flex items-center gap-3 text-indigo-600 dark:text-indigo-300 font-bold tracking-tight">
                    <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                    CHAGE INTELLIGENCE CONSOLE
                  </div>
                  <button onClick={() => { setAdvice(null); setSearchAdvice(null); setSummaryReport(null); }} className="text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full"><X className="w-5 h-5" /></button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-white/10 p-4">
                  <AIResponseCard title="CHAGE ADVICE" icon={<MessageCircle />} content={advice} onPlay={() => handlePlayVoice(advice)} isPlaying={isPlaying} />
                  <AIResponseCard title="BEHAVIORAL RESEARCH" icon={<Globe />} content={searchAdvice?.text} onPlay={() => handlePlayVoice(searchAdvice?.text)} isPlaying={isPlaying} sources={searchAdvice?.sources} />
                  <AIResponseCard title="PERIODIC REPORT" icon={<FileText />} content={summaryReport} />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="space-y-12">
          {/* Error Banner */}
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-2xl p-4 flex items-center justify-between gap-4 overflow-hidden"
              >
                <div className="flex items-center gap-3">
                  <AlertCircle className="w-5 h-5 text-red-500" />
                  <p className="text-sm font-medium text-red-700 dark:text-red-400">{error}</p>
                </div>
                <button onClick={() => setError(null)} className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded-lg transition-colors">
                  <X className="w-4 h-4 text-red-500" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Main Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-8 space-y-8">
              <div className="glass-card overflow-hidden">
                <div className="p-8 border-b border-slate-200/50 dark:border-white/5">
                  <div className="flex justify-between items-end mb-8">
                    <h3 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
                      <List className="w-6 h-6 text-indigo-500" /> Activity Drilldown
                    </h3>
                    <div className="px-3 py-1 bg-slate-100 dark:bg-white/5 rounded-lg border border-slate-200 dark:border-white/10 text-[10px] font-bold text-slate-500 tracking-widest uppercase">
                      {filteredData.length} records matched
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <FilterGroup label="Start" value={startDate} options={uniqueDates} onChange={setStartDate} icon={<Calendar />} />
                    <FilterGroup label="End" value={endDate} options={uniqueDates} onChange={setEndDate} icon={<Calendar />} />
                    <FilterGroup label="Category" value={filterCategory} options={["All", ...Object.keys(categoryColors)]} onChange={setFilterCategory} icon={<LayoutDashboard />} />
                    <FilterGroup label="Score" value={filterScore} options={["All", "Positive", "Negative"]} onChange={setFilterScore} icon={<Activity />} />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="text-[10px] font-bold text-slate-400 dark:text-slate-500 tracking-[0.2em] uppercase border-b border-slate-200/50 dark:border-white/5">
                      <tr>
                        <th className="px-8 py-5">Timestamp</th>
                        <th className="px-8 py-5">Tag</th>
                        <th className="px-8 py-5">Topic</th>
                        <th className="px-8 py-5 text-center">Energy</th>
                        <th className="px-8 py-5"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-medium">
                      {filteredData.slice(-20).reverse().map((row, idx) => (
                        <motion.tr
                          key={idx} onClick={() => setSelectedRow(row)}
                          whileHover={{ backgroundColor: isDarkMode ? "rgba(255,255,255,0.02)" : "rgba(0,0,0,0.02)" }}
                          className="cursor-pointer group transition-colors duration-200"
                        >
                          <td className="px-8 py-6 text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">{row.date}</td>
                          <td className="px-8 py-6">
                            <span
                              className="px-3 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase shadow-sm"
                              style={{ backgroundColor: `${categoryColors[row.category]}15`, color: categoryColors[row.category] }}
                            >
                              {row.category}
                            </span>
                          </td>
                          <td className="px-8 py-6 text-sm font-semibold text-slate-700 dark:text-slate-300 truncate max-w-[240px] group-hover:text-indigo-600 dark:group-hover:text-white transition-colors">{row.topic}</td>
                          <td className="px-8 py-6 text-center">
                            <div className={cn(
                              "inline-flex items-center gap-1 font-bold text-sm",
                              row.score > 0 ? "text-emerald-600 dark:text-emerald-400" : row.score < 0 ? "text-rose-600 dark:text-rose-400" : "text-slate-400 dark:text-slate-500"
                            )}>
                              {row.score > 0 ? '+' : ''}{row.score}
                              <div className={cn("w-1.5 h-1.5 rounded-full", row.score > 0 ? "bg-emerald-500" : row.score < 0 ? "bg-rose-500" : "bg-slate-500")} />
                            </div>
                          </td>
                          <td className="px-8 py-6 text-right">
                            <ChevronRight className="w-5 h-5 text-slate-300 dark:text-slate-700 group-hover:text-indigo-500 dark:group-hover:text-indigo-400 transition-all duration-300 transform group-hover:translate-x-1" />
                          </td>
                        </motion.tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Side Panels */}
            <div className="lg:col-span-4 space-y-8">
              <div className="glass-card p-8">
                <h4 className="text-sm font-bold text-slate-400 mb-8 flex items-center justify-between tracking-widest">
                  ENERGY TREND
                  <TrendingUp className="w-4 h-4 text-indigo-500" />
                </h4>
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={data.slice(-30)}>
                      <defs>
                        <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#6366f1" stopOpacity={0.3} />
                          <stop offset="100%" stopColor="#6366f1" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={isDarkMode ? "#ffffff05" : "#00000005"} vertical={false} />
                      <XAxis dataKey="date" hide />
                      <YAxis hide domain={[-5, 5]} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDarkMode ? '#1e293b' : '#ffffff',
                          border: isDarkMode ? '1px solid #334155' : '1px solid #e2e8f0',
                          borderRadius: '12px',
                          boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)'
                        }}
                        itemStyle={{ color: isDarkMode ? '#f1f5f9' : '#1e293b', fontWeight: 'bold' }}
                        labelStyle={{ display: 'none' }}
                      />
                      <Area type="monotone" dataKey="score" stroke="#6366f1" strokeWidth={3} fill="url(#trendGrad)" baseLine={0} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="glass-card p-8 bg-indigo-50 dark:bg-indigo-600/10 border-indigo-200 dark:border-indigo-500/20 relative overflow-hidden group shadow-indigo-100/50 dark:shadow-none">
                <div className="absolute -right-6 -top-6 w-32 h-32 bg-indigo-500/10 dark:bg-indigo-500/20 blur-3xl rounded-full group-hover:scale-150 transition-transform duration-700" />
                <div className="relative z-10">
                  <h4 className="flex items-center gap-2 text-indigo-600 dark:text-indigo-300 font-bold text-xs tracking-widest uppercase mb-4">
                    <Heart className="w-4 h-4 fill-indigo-500 dark:fill-indigo-400 animate-pulse" /> Message from Chage
                  </h4>
                  <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed font-medium italic">
                    「イシケン、今日も1日お疲れ様！<br />
                    分析はボクに任せて、キミはやりたいことに全力投球してね！ボクが全力でバックアップするよ！」
                  </p>
                  <div className="mt-6 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-indigo-600 flex items-center justify-center border-2 border-slate-50 dark:border-slate-950 shadow-md">
                      <Brain className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <p className="text-slate-900 dark:text-white text-xs font-bold">Chage</p>
                      <p className="text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase tracking-tighter">Your Intelligence Partner</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <SettingsModal
            isOpen={showSettings}
            onClose={() => setShowSettings(false)}
            apiKey={apiKey}
            setApiKey={setApiKey}
          />
        )}
      </AnimatePresence>

      {/* Modal Overlay (Activity Detail) */}
      <AnimatePresence>
        {selectedRow && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setSelectedRow(null)}
              className="absolute inset-0 bg-slate-900/40 dark:bg-slate-950/80 backdrop-blur-md"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 40 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 40 }}
              className="relative w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-[32px] overflow-hidden shadow-2xl"
            >
              <div className="p-10 max-h-[90vh] overflow-y-auto custom-scrollbar">
                <button onClick={() => setSelectedRow(null)} className="absolute top-8 right-8 text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors bg-slate-100 dark:bg-white/5 p-2 rounded-xl"><X className="w-6 h-6" /></button>

                <header className="flex items-start gap-5 mb-10">
                  <div className="p-4 bg-indigo-500/10 rounded-2xl">
                    <History className="w-8 h-8 text-indigo-500 dark:text-indigo-400" />
                  </div>
                  <div>
                    <p className="text-indigo-600 dark:text-indigo-400 text-xs font-bold uppercase tracking-widest mb-1">{selectedRow.date}</p>
                    <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white leading-tight">{selectedRow.topic}</h2>
                  </div>
                </header>

                <div className="grid grid-cols-2 lg:grid-cols-3 gap-6 mb-10">
                  <DetailBox label="Category" value={selectedRow.category} color={categoryColors[selectedRow.category]} isDarkMode={isDarkMode} />
                  <DetailBox label="Energy Score" value={`${selectedRow.score > 0 ? '+' : ''}${selectedRow.score} pt`} color={selectedRow.score > 0 ? '#059669' : '#dc2626'} isDarkMode={isDarkMode} />
                  <DetailBox label="ABC Analysis" value="先行事象 (A)" color="#6366f1" isDarkMode={isDarkMode} />
                </div>

                <div className="space-y-10">
                  {/* ABC Analysis Section */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="text-[10px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-[0.2em] mb-3 block flex items-center gap-2">
                        <Target className="w-3 h-3 text-indigo-500" /> Trigger (Antecedent)
                      </label>
                      <div className="bg-slate-50 dark:bg-white/5 p-6 rounded-2xl border border-slate-200 dark:border-white/5 text-slate-600 dark:text-slate-300 font-medium leading-relaxed shadow-inner">
                        {selectedRow.trigger || "この行動を誘発した要因を分析中です...（通常は直前の出来事や環境が該当します）"}
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-[0.2em] mb-3 block flex items-center gap-2">
                        <Activity className="w-3 h-3 text-violet-500" /> Behavior
                      </label>
                      <div className="bg-slate-50 dark:bg-white/5 p-6 rounded-2xl border border-slate-200 dark:border-white/5 text-slate-600 dark:text-slate-300 leading-relaxed italic border-l-4 border-l-indigo-500 shadow-inner">
                        "{selectedRow.content}"
                      </div>
                    </div>
                  </div>

                  {/* Reframing / Insight Section */}
                  {selectedRow.score < 0 && (
                    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="bg-indigo-50 dark:bg-indigo-500/5 p-8 rounded-[28px] border border-indigo-100 dark:border-indigo-500/10 relative overflow-hidden">
                      <div className="absolute top-0 right-0 p-4 opacity-10">
                        <Sparkles className="w-20 h-20 text-indigo-500" />
                      </div>
                      <label className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 uppercase tracking-[0.2em] mb-4 block flex items-center gap-2">
                        <Brain className="w-4 h-4" /> Cognitive Reframing (再構成)
                      </label>
                      <p className="text-indigo-900 dark:text-indigo-200 font-bold text-lg mb-4 leading-snug">
                        「{selectedRow.topic}」を別の視点で見ると...
                      </p>
                      <div className="text-indigo-700/80 dark:text-indigo-300/80 text-sm leading-relaxed space-y-3 font-medium">
                        <p>このマイナスは、あなたが今の状況に対して**「真剣に向き合っている証拠」**です。失敗ではなく「調整が必要なサイン」として捉えてみましょう。</p>
                        <div className="flex gap-2 items-center text-xs font-bold bg-white/50 dark:bg-indigo-500/20 w-fit px-4 py-2 rounded-full border border-indigo-200 dark:border-indigo-500/30">
                          <ArrowUpRight className="w-3 h-3" /> 次のアクション: 5分間だけ環境を変えて深呼吸する
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {selectedRow.chage_insight && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/5 p-6 rounded-2xl border border-emerald-100 dark:border-emerald-500/10">
                      <label className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 uppercase tracking-[0.2em] mb-3 block flex items-center gap-2">
                        <MessageCircle className="w-3 h-3" /> Chage's Original Insight
                      </label>
                      <p className="text-emerald-800 dark:text-emerald-200 font-medium leading-relaxed">{selectedRow.chage_insight}</p>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

// --- Sub-Components ---
const NavButton = ({ icon, label, onClick, disabled, active, color, isLoading }) => (
  <button
    onClick={onClick} disabled={disabled || isLoading}
    className={cn(
      "px-5 py-2.5 rounded-xl transition-all duration-300 flex items-center gap-2 font-bold text-xs uppercase tracking-wider disabled:opacity-30 min-w-[120px] justify-center",
      active ? `bg-indigo-600 dark:bg-indigo-500 text-white shadow-lg` : `text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5`
    )}
  >
    {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : React.cloneElement(icon, { className: "w-4 h-4" })}
    {label}
  </button>
);

const StatCard = ({ icon, title, value, unit, delay }) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: delay * 0.1 }}
    className="glass-card glass-hover p-6 flex flex-col justify-between h-40 group"
  >
    <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-white/5 flex items-center justify-center border border-slate-200 dark:border-white/10 group-hover:scale-110 group-hover:rotate-6 transition-all duration-500 shadow-sm">
      {React.cloneElement(icon, { className: "w-6 h-6" })}
    </div>
    <div>
      <p className="text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase tracking-widest mb-1">{title}</p>
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-black text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">{value}</span>
        <span className="text-xs font-bold text-slate-400 dark:text-slate-500">{unit}</span>
      </div>
    </div>
  </motion.div>
);

const AIResponseCard = ({ title, icon, content, onPlay, isPlaying, sources }) => (
  <div className="p-6">
    <div className="flex justify-between items-start mb-6">
      <h4 className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-[0.3em] flex items-center gap-2">
        {React.cloneElement(icon, { className: "w-3 h-3 text-indigo-500" })} {title}
      </h4>
      {onPlay && (
        <button onClick={onPlay} disabled={isPlaying} className="bg-indigo-100 dark:bg-indigo-500/10 hover:bg-indigo-200 dark:hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 p-2.5 rounded-xl transition-all active:scale-95 disabled:opacity-20 shadow-sm">
          {isPlaying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
        </button>
      )}
    </div>
    <div className="max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
      {content ? <MarkdownRenderer text={content} /> : <div className="text-slate-400 dark:text-slate-600 italic text-sm">Waiting for action...</div>}
    </div>
    {sources && sources.length > 0 && (
      <div className="mt-6 flex flex-wrap gap-2">
        {sources.map((s, i) => (
          <a key={i} href={s.uri} target="_blank" rel="noreferrer" className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 px-3 py-1 rounded-full border border-indigo-100 dark:border-indigo-500/20 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-colors shadow-sm">
            {s.title}
          </a>
        ))}
      </div>
    )}
  </div>
);

const FilterGroup = ({ label, value, options, onChange, icon }) => (
  <div className="space-y-2">
    <label className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest flex items-center gap-1.5 opacity-80">
      {React.cloneElement(icon, { className: "w-3 h-3" })}
      {label}
    </label>
    <select
      value={value} onChange={e => onChange(e.target.value)}
      className="w-full bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 px-4 py-3 outline-none focus:border-indigo-400 dark:focus:border-indigo-500/50 hover:bg-slate-100 dark:hover:bg-white/10 transition-all appearance-none cursor-pointer shadow-inner"
    >
      {options.map((o) => <option key={o} value={o} className="bg-white dark:bg-slate-900 border-none">{o}</option>)}
    </select>
  </div>
);

const DetailBox = ({ label, value, color, isDarkMode }) => (
  <div className="bg-slate-50 dark:bg-white/5 border border-slate-100 dark:border-white/5 p-5 rounded-3xl group hover:bg-slate-100 dark:hover:bg-white/10 transition-all duration-300 shadow-inner">
    <p className="text-[10px] font-black text-slate-400 dark:text-slate-600 uppercase tracking-[0.2em] mb-2">{label}</p>
    <p className="text-lg font-bold" style={{ color }}>{value}</p>
  </div>
);

export default App;
