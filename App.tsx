
import React, { useState, useEffect, useRef } from 'react';
import { Language, GenerationState, ChatMessage, Thread, UserProfile } from './types';
import { generateAcademicResearchStream } from './services/geminiService';
import { LOADING_MESSAGES, RESEARCH_MODES, ResearchMode } from './constants';
import { supabase, isSupabaseConfigured } from './lib/supabase';

interface Source {
  web?: { uri: string; title: string };
}

const FREE_LIMIT = 5;
const RETENTION_DAYS = 30;

const App: React.FC = () => {
  // SaaS States
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [isCloudActive, setIsCloudActive] = useState(false);

  // Thread Management
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  
  // Research State
  const [topic, setTopic] = useState('');
  const [mode, setMode] = useState<ResearchMode>('critical');
  const [currentResponse, setCurrentResponse] = useState('');
  const [sources, setSources] = useState<Source[]>([]);
  const [state, setState] = useState<GenerationState>({
    isGenerating: false,
    content: '',
    error: null,
  });
  
  const [loadingMsgIndex, setLoadingMsgIndex] = useState(0);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Auth Initialization with Fetch Error Handling
  useEffect(() => {
    const initAuth = async () => {
      // Don't even try to fetch if not configured to avoid "Failed to fetch"
      if (!isSupabaseConfigured || !supabase) {
        setIsCloudActive(false);
        const localUser = localStorage.getItem('juris_mock_session');
        if (localUser) setSession({ user: JSON.parse(localUser) });
        return;
      }

      try {
        const { data: { session: currentSession }, error } = await supabase.auth.getSession();
        if (error) throw error;
        setSession(currentSession);
        setIsCloudActive(true);
      } catch (err) {
        console.warn('Supabase connection failed, entering Local Mode');
        setIsCloudActive(false);
        const localUser = localStorage.getItem('juris_mock_session');
        if (localUser) setSession({ user: JSON.parse(localUser) });
      }
    };

    initAuth();

    if (supabase) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
        setSession(newSession);
      });
      return () => subscription.unsubscribe();
    }
  }, []);

  // Fetch SaaS Data
  useEffect(() => {
    if (session) {
      syncProfile();
      syncThreads();
    }
  }, [session, isCloudActive]);

  const syncProfile = async () => {
    if (!isCloudActive || !supabase) {
      const localProfile = localStorage.getItem(`profile_${session.user.id}`);
      if (localProfile) {
        setProfile(JSON.parse(localProfile));
      } else {
        const def: UserProfile = { id: session.user.id, plan: 'free', daily_usage: 0, last_reset: new Date().toISOString() };
        setProfile(def);
        localStorage.setItem(`profile_${session.user.id}`, JSON.stringify(def));
      }
      return;
    }

    try {
      const { data, error } = await supabase.from('user_profiles').select('*').single();
      if (!error && data) setProfile(data);
      else if (error && error.code === 'PGRST116') {
        const { data: newP } = await supabase.from('user_profiles').insert({ user_id: session.user.id, plan: 'free', daily_usage: 0 }).select().single();
        if (newP) setProfile(newP);
      }
    } catch (e) { console.error('Profile sync failed', e); }
  };

  const syncThreads = async () => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - RETENTION_DAYS);

    if (!isCloudActive || !supabase) {
      const localThreads = JSON.parse(localStorage.getItem(`threads_${session.user.id}`) || '[]');
      const valid = localThreads.filter((t: any) => new Date(t.created_at) > cutoff);
      setThreads(valid);
      return;
    }

    try {
      const { data } = await supabase
        .from('research_threads')
        .select('*')
        .gt('created_at', cutoff.toISOString())
        .order('created_at', { ascending: false });
      if (data) setThreads(data);
    } catch (e) { console.error('Threads sync failed', e); }
  };

  const loadThread = async (id: string) => {
    setActiveThreadId(id);
    if (!isCloudActive || !supabase) {
      const localMsgs = JSON.parse(localStorage.getItem(`msgs_${id}`) || '[]');
      setHistory(localMsgs);
      return;
    }

    try {
      const { data } = await supabase.from('research_messages').select('*').eq('thread_id', id).order('created_at', { ascending: true });
      if (data) setHistory(data.map(m => ({ role: m.role as any, text: m.content })));
    } catch (e) { console.error('Messages sync failed', e); }
  };

  const createNewThread = () => {
    setActiveThreadId(null);
    setHistory([]);
    setSources([]);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsAuthLoading(true);
    
    if (!isCloudActive || !supabase) {
      const mockUser = { id: 'user_' + Math.random().toString(36).substr(2, 5), email: authEmail };
      localStorage.setItem('juris_mock_session', JSON.stringify(mockUser));
      setSession({ user: mockUser });
      setIsAuthLoading(false);
      return;
    }

    try {
      const res = authMode === 'signin' 
        ? await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
        : await supabase.auth.signUp({ email: authEmail, password: authPassword });
      if (res.error) throw res.error;
    } catch (err: any) {
      alert(err.message || 'Auth Failure');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const signOut = async () => {
    if (supabase) await supabase.auth.signOut();
    localStorage.removeItem('juris_mock_session');
    setSession(null);
    setThreads([]);
    setHistory([]);
    setActiveThreadId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || state.isGenerating || !session || !profile) return;

    if (profile.plan === 'free' && profile.daily_usage >= FREE_LIMIT) {
      alert("لقد وصلت إلى الحد اليومي (5 أبحاث). يرجى الترقية للحصول على وصول غير محدود.");
      return;
    }

    const originalTopic = topic;
    const formattedTopic = `[نمط ${RESEARCH_MODES.find(m => m.id === mode)?.label}]: ${originalTopic}`;
    
    setState({ isGenerating: true, content: '', error: null });
    setCurrentResponse('');
    setTopic('');

    await generateAcademicResearchStream(
      { topic: formattedTopic, language: Language.ARABIC, history },
      (chunk) => setCurrentResponse(chunk),
      (groundingChunks) => setSources(prev => [...prev, ...groundingChunks]),
      async (fullContent) => {
        let tId = activeThreadId;

        // Persist
        if (!isCloudActive || !supabase) {
          if (!tId) {
            tId = 't_' + Date.now();
            const nt: Thread = { id: tId, title: originalTopic.substring(0, 40), created_at: new Date().toISOString(), expires_at: '' };
            const nts = [nt, ...threads];
            localStorage.setItem(`threads_${session.user.id}`, JSON.stringify(nts));
            setThreads(nts);
            setActiveThreadId(tId);
          }
          const nMsgs = [...history, { role: 'user', text: originalTopic }, { role: 'model', text: fullContent }];
          localStorage.setItem(`msgs_${tId}`, JSON.stringify(nMsgs));
          
          const up = { ...profile, daily_usage: profile.daily_usage + 1 };
          setProfile(up);
          localStorage.setItem(`profile_${session.user.id}`, JSON.stringify(up));
        } else {
          if (!tId) {
            const { data } = await supabase.from('research_threads').insert({ user_id: session.user.id, title: originalTopic.substring(0, 50) }).select().single();
            tId = data.id;
            setActiveThreadId(tId);
            syncThreads();
          }
          await supabase.from('research_messages').insert([
            { thread_id: tId, role: 'user', content: originalTopic },
            { thread_id: tId, role: 'model', content: fullContent }
          ]);
          const { data: up } = await supabase.from('user_profiles').update({ daily_usage: profile.daily_usage + 1 }).eq('user_id', session.user.id).select().single();
          if (up) setProfile(up);
        }

        setHistory(prev => [...prev, { role: 'user', text: originalTopic }, { role: 'model', text: fullContent }]);
        setCurrentResponse('');
        setState({ isGenerating: false, content: fullContent, error: null });
      },
      (error) => {
        setState({ isGenerating: false, content: '', error });
        setTopic(originalTopic);
      }
    );
  };

  useEffect(() => {
    let interval: any;
    if (state.isGenerating && currentResponse === '') {
      interval = setInterval(() => setLoadingMsgIndex((prev) => (prev + 1) % LOADING_MESSAGES.length), 2500);
    }
    return () => clearInterval(interval);
  }, [state.isGenerating, currentResponse]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history, currentResponse, state.isGenerating]);

  if (!session) {
    return (
      <div className="min-h-screen bg-[#020617] flex items-center justify-center p-6 relative">
        <div className="absolute top-0 right-0 w-64 h-64 bg-orange-500/5 blur-[120px] rounded-full"></div>
        <div className="w-full max-w-md bg-[#070c1b] border border-white/5 p-12 rounded-[3rem] shadow-2xl relative z-10">
          <div className="text-center mb-12">
            <div className="w-20 h-20 bg-gradient-to-br from-orange-400 to-orange-600 rounded-3xl flex items-center justify-center mx-auto mb-8 shadow-2xl shadow-orange-500/10">
              <span className="text-4xl font-black text-[#020617]">J</span>
            </div>
            <h1 className="text-3xl font-bold text-white serif-font mb-2">JurisAI <span className="text-orange-400">Peach</span></h1>
            <p className="text-slate-500 text-xs arabic-font uppercase tracking-widest opacity-60">نظام الأبحاث القانونية السيادية</p>
          </div>
          <form onSubmit={handleAuth} className="space-y-6">
            <input type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} className="w-full bg-white/[0.03] border border-white/5 px-6 py-4 rounded-2xl text-white outline-none focus:border-orange-500/50" placeholder="البريد الأكاديمي" required />
            <input type="password" value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} className="w-full bg-white/[0.03] border border-white/5 px-6 py-4 rounded-2xl text-white outline-none focus:border-orange-500/50" placeholder="كلمة المرور" required />
            <button type="submit" disabled={isAuthLoading} className="w-full bg-orange-500 hover:bg-orange-400 py-5 rounded-2xl font-black text-[#020617] transition-all hover:scale-[1.02] active:scale-95 shadow-xl shadow-orange-500/10">
              {isAuthLoading ? 'جاري التحقق...' : authMode === 'signin' ? 'دخول للمنصة' : 'إنشاء حساب'}
            </button>
          </form>
          <button onClick={() => setAuthMode(authMode === 'signin' ? 'signup' : 'signin')} className="w-full mt-8 text-[11px] font-bold text-slate-600 hover:text-orange-400 transition-colors uppercase tracking-[0.2em]">
            {authMode === 'signin' ? "لا تملك حساباً؟ انضم للأكاديمية" : "لديك حساب بالفعل؟ سجل دخولك"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#020617] text-slate-200 rtl font-sans" dir="rtl">
      
      {/* SaaS Sidebar */}
      <aside className="w-80 bg-[#070c1b] border-l border-white/5 flex flex-col hidden lg:flex">
        <div className="p-8 border-b border-white/5">
          <div className="flex items-center gap-3 mb-10">
            <div className="w-10 h-10 bg-orange-500 rounded-xl flex items-center justify-center font-black text-xl text-[#020617]">J</div>
            <h1 className="text-lg font-bold text-white serif-font">JurisAI <span className="text-orange-400">Pro</span></h1>
          </div>
          <button onClick={createNewThread} className="w-full py-4 bg-orange-500/5 hover:bg-orange-500/10 border border-orange-500/20 rounded-2xl text-[11px] font-black text-orange-400 transition-all flex items-center justify-center gap-3 uppercase tracking-widest group">
             <svg className="w-4 h-4 transition-transform group-hover:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M12 4v16m8-8H4" /></svg>
             بدء بحث جديد
          </button>
        </div>

        <div className="flex-grow overflow-y-auto p-6 space-y-8 custom-scrollbar">
          <div>
            <div className="flex justify-between items-center mb-6 px-2">
              <h3 className="text-[10px] font-black text-slate-600 uppercase tracking-[0.2em]">تاريخ الأبحاث</h3>
              <span className="text-[8px] font-black text-orange-500/40 bg-orange-500/5 px-2 py-0.5 rounded-full uppercase tracking-tighter">30D Limit</span>
            </div>
            <div className="space-y-1">
              {threads.map((t) => (
                <button key={t.id} onClick={() => loadThread(t.id)} className={`w-full text-right p-4 rounded-2xl transition-all text-[11px] border flex flex-col gap-1.5 ${activeThreadId === t.id ? 'bg-orange-500/10 border-orange-500/30 text-white' : 'hover:bg-white/5 border-transparent text-slate-500'}`}>
                  <span className="truncate font-bold">{t.title}</span>
                  <span className="text-[9px] opacity-30">نشط حتى {RETENTION_DAYS - Math.floor((Date.now() - new Date(t.created_at).getTime()) / (1000*60*60*24))} يوم</span>
                </button>
              ))}
            </div>
          </div>
          
          {sources.length > 0 && (
            <div className="animate-fade-in space-y-4">
              <h3 className="text-[10px] font-black text-orange-400 uppercase tracking-widest px-2">المصادر الرقمية</h3>
              <div className="space-y-2">
                {sources.map((s, idx) => s.web && (
                  <a key={idx} href={s.web.uri} target="_blank" rel="noopener noreferrer" className="block p-4 bg-orange-500/[0.02] border border-orange-500/10 rounded-2xl text-[10px] text-slate-500 hover:text-orange-400 transition-all truncate">
                    • {s.web.title || s.web.uri}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="p-6 border-t border-white/5 bg-black/40 space-y-6">
          <div className="bg-gradient-to-br from-white/[0.03] to-transparent border border-white/5 p-5 rounded-[2rem]">
            <div className="flex justify-between items-center mb-4">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">الاستهلاك اليومي</span>
              <span className="text-[11px] font-black text-orange-400">{profile?.daily_usage || 0} / {FREE_LIMIT}</span>
            </div>
            <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden mb-5">
              <div className="bg-orange-500 h-full transition-all duration-1000" style={{ width: `${Math.min(100, ((profile?.daily_usage || 0) / FREE_LIMIT) * 100)}%` }}></div>
            </div>
            <button className="w-full py-3 bg-white text-[#020617] rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-orange-400 transition-all">Upgrade to Pro</button>
          </div>
          
          <div className="flex items-center justify-between p-4 bg-white/5 rounded-2xl">
             <div className="flex items-center gap-3">
               <div className={`w-2 h-2 rounded-full ${isCloudActive ? 'bg-green-500 shadow-[0_0_10px_rgba(34,197,94,0.5)]' : 'bg-yellow-500 animate-pulse'}`}></div>
               <span className="text-[10px] text-slate-400 truncate max-w-[100px] font-bold">{session?.user?.email}</span>
             </div>
             <button onClick={signOut} className="text-[10px] text-red-400 font-black hover:text-red-300 uppercase">خروج</button>
          </div>
        </div>
      </aside>

      <main className="flex-grow flex flex-col h-screen overflow-hidden relative">
        <header className="h-20 border-b border-white/5 flex items-center justify-between px-10 bg-[#020617]/80 backdrop-blur-3xl z-40">
           <div className="flex gap-4">
            {RESEARCH_MODES.map((m) => (
              <button key={m.id} onClick={() => setMode(m.id as ResearchMode)} className={`px-6 py-2.5 rounded-2xl text-[11px] font-black border uppercase tracking-widest transition-all ${mode === m.id ? 'bg-orange-500 border-orange-500 text-[#020617] shadow-xl' : 'border-white/5 text-slate-500 hover:text-white'}`}>{m.label}</button>
            ))}
          </div>
          {!isCloudActive && <span className="text-[8px] font-black text-yellow-500 bg-yellow-500/10 px-2 py-1 rounded-full uppercase tracking-widest">Local Session</span>}
        </header>

        <div className="flex-grow overflow-y-auto p-8 md:p-20 space-y-24 custom-scrollbar pb-60">
          {history.length === 0 && !state.isGenerating && (
            <div className="h-full flex flex-col items-center justify-center max-w-2xl mx-auto text-center animate-fade-in mt-20">
              <div className="w-24 h-24 bg-white/[0.02] border border-white/5 rounded-[2.5rem] flex items-center justify-center mb-12 shadow-3xl">
                <svg className="w-12 h-12 text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.246.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5S19.832 5.477 21 6.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
              </div>
              <h2 className="text-4xl font-bold text-white mb-8 serif-font leading-tight">مختبر التحليل <span className="text-orange-400">القانوني السيادي</span></h2>
              <p className="text-slate-500 text-xl arabic-font leading-relaxed font-light italic">"أنتِ لا تريدين شرحاً عاماً أو سرداً للمعلومات، بل تريدين تفكيكاً للنص القانوني واستخراجاً للمسكوت عنه"</p>
            </div>
          )}

          {history.map((msg, i) => (
            <div key={i} className={`flex ${msg.role === 'user' ? 'justify-start opacity-40' : 'justify-start'} animate-fade-in`}>
              <div className={`max-w-[95%] p-14 md:p-20 rounded-[4rem] border transition-all ${msg.role === 'user' ? 'bg-transparent border-white/5 mr-8' : 'bg-gradient-to-br from-white/[0.02] to-transparent border-white/10 shadow-3xl'}`}>
                <article className="prose-academic arabic-font text-2xl text-slate-200 leading-[2.4] text-justify">
                  {msg.text.split('\n').map((p, pi) => p.trim() ? <p key={pi} className="mb-10 last:mb-0">{p}</p> : null)}
                </article>
              </div>
            </div>
          ))}

          {currentResponse && (
            <div className="flex justify-start">
              <div className="max-w-[95%] p-14 md:p-20 bg-gradient-to-br from-white/[0.04] to-transparent border border-orange-500/20 rounded-[4rem] shadow-2xl relative animate-fade-in">
                <div className="absolute -top-4 right-16 bg-orange-500 text-[#020617] px-5 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest shadow-lg">Cloud Reasoning Active</div>
                <article className="prose-academic arabic-font text-2xl text-slate-200 leading-[2.4] text-justify">
                  {currentResponse.split('\n').map((p, pi) => p.trim() ? <p key={pi} className="mb-10 last:mb-0">{p}</p> : null)}
                  <span className="inline-block w-2.5 h-8 bg-orange-500 animate-pulse ml-3 align-middle"></span>
                </article>
              </div>
            </div>
          )}

          {state.isGenerating && !currentResponse && (
            <div className="flex items-center gap-10 p-16 bg-white/[0.02] border border-white/5 rounded-[3.5rem] w-fit backdrop-blur-3xl mx-auto md:mx-0">
              <div className="w-14 h-14 border-4 border-orange-500/10 border-t-orange-500 rounded-full animate-spin"></div>
              <div className="flex flex-col gap-2">
                <span className="text-xl text-white font-bold serif-font uppercase tracking-tight">Deconstructing Hypothesis</span>
                <span className="text-[11px] text-orange-400 font-black uppercase tracking-[0.3em] animate-pulse">{LOADING_MESSAGES[loadingMsgIndex]}</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        <div className="absolute bottom-0 left-0 right-0 p-10 bg-gradient-to-t from-[#020617] via-[#020617]/90 to-transparent pt-32">
          <div className="max-w-5xl mx-auto">
            <div className="bg-[#0f172a]/80 border border-white/10 rounded-[3rem] p-4 shadow-3xl backdrop-blur-3xl focus-within:border-orange-500/40 transition-all focus-within:ring-[40px] focus-within:ring-orange-500/5 group">
              <form onSubmit={handleSubmit} className="flex gap-5 items-end">
                <textarea 
                  value={topic} 
                  onChange={(e) => setTopic(e.target.value)} 
                  onKeyDown={(e) => { if(e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(e); }}}
                  placeholder="صغ الإشكالية القانونية بدقة..." 
                  className="flex-grow bg-transparent border-none px-8 py-6 text-2xl focus:ring-0 outline-none resize-none min-h-[80px] max-h-[300px] text-white arabic-font placeholder:text-slate-800"
                />
                <button type="submit" disabled={state.isGenerating || !topic.trim()} className="bg-orange-500 hover:bg-orange-400 text-[#020617] w-20 h-20 rounded-[2rem] flex items-center justify-center disabled:opacity-5 transition-all shadow-2xl active:scale-95 flex-shrink-0 group-focus-within:shadow-orange-500/20">
                  <svg className="w-9 h-9 transform -rotate-90 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M14 5l7 7m0 0l-7 7m7-7H3" /></svg>
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 5px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(249, 115, 22, 0.05); border-radius: 20px; }
        .shadow-3xl { box-shadow: 0 60px 120px -30px rgba(0,0,0,0.8); }
        .animate-fade-in { animation: fade-in 0.8s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        @keyframes fade-in { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </div>
  );
};

export default App;
