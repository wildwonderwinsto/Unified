import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Movie, TVDetails } from '../types';
import { X, ChevronDown, MonitorPlay, ChevronRight, ChevronLeft, Layers, Play } from 'lucide-react';
import { getTVDetails } from '../services/tmdb';

interface PlayerProps {
  movie: Movie | null;
  onClose: () => void;
  apiKey: string;
  proxyEnabled?: boolean;
  adBlockEnabled?: boolean;
}

type ServerOption = 'vidlink' | 'vidsrc' | 'vidsrcto';

// Ad blocking patterns based on common ad domains
const AD_BLOCK_PATTERNS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google',
  'pagead2.googlesyndication',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'adsterra.com',
  'exoclick.com',
  'juicyads.com',
  'trafficjunky.com',
  'adnxs.com',
  'adsrvr.org',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'criteo.com',
  'taboola.com',
  'outbrain.com',
  'mgid.com',
  'revcontent.com',
  'zedo.com',
  'bidswitch.net',
  'casalemedia.com',
  'advertising.com',
  'adobedtm.com',
  'clickadu.com',
  'pushwoosh.com',
  'pushengage.com'
];

const Player: React.FC<PlayerProps> = ({ movie, onClose, apiKey, proxyEnabled = true, adBlockEnabled = true }) => {
  const [server, setServer] = useState<ServerOption>('vidlink');
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [tvDetails, setTvDetails] = useState<TVDetails | null>(null);
  const [iframeKey, setIframeKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Scroll lock
  useEffect(() => {
    const doc = document.documentElement;
    const body = document.body;
    const originalHtmlOverflow = doc.style.overflow;
    const originalBodyOverflow = body.style.overflow;
    const originalBodyHeight = body.style.height;

    doc.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.height = '100vh';

    return () => {
      doc.style.overflow = originalHtmlOverflow;
      body.style.overflow = originalBodyOverflow;
      body.style.height = originalBodyHeight;
    };
  }, []);

  // Title update
  useEffect(() => {
    if (movie) {
      const title = movie.title || movie.name;
      document.title = `Watch: ${title}`;
    }
  }, [movie]);

  // Force iframe reload on server change
  useEffect(() => {
    setIframeKey(prev => prev + 1);
  }, [server, season, episode, movie?.id]);

  // Ad blocking injection
  useEffect(() => {
    if (!adBlockEnabled || !iframeRef.current) return;

    const injectAdBlocker = () => {
      try {
        const iframe = iframeRef.current;
        if (!iframe?.contentWindow) return;

        // Create ad blocking script
        const adBlockScript = `
          (function() {
            const adPatterns = ${JSON.stringify(AD_BLOCK_PATTERNS)};
            
            // Override XMLHttpRequest
            const originalXHR = window.XMLHttpRequest;
            window.XMLHttpRequest = function() {
              const xhr = new originalXHR();
              const originalOpen = xhr.open;
              xhr.open = function(method, url) {
                if (adPatterns.some(p => url.includes(p))) {
                  return;
                }
                return originalOpen.apply(this, arguments);
              };
              return xhr;
            };

            // Override fetch
            const originalFetch = window.fetch;
            window.fetch = function(url, options) {
              if (typeof url === 'string' && adPatterns.some(p => url.includes(p))) {
                return Promise.resolve(new Response('', { status: 200 }));
              }
              return originalFetch.apply(this, arguments);
            };

            // Block popup windows
            window.open = function() { return null; };

            // Hide common ad elements
            const style = document.createElement('style');
            style.textContent = \`
              [class*="ad-"], [class*="ads-"], [id*="ad-"], [id*="ads-"],
              [class*="popup"], [class*="overlay"], [class*="modal"]:not([class*="player"]),
              iframe[src*="ad"], iframe[src*="pop"], iframe[src*="banner"],
              div[style*="z-index: 9999"], div[style*="z-index:9999"],
              .ad-container, .ads-container, #ad-container, #ads-container {
                display: none !important;
                visibility: hidden !important;
                opacity: 0 !important;
                pointer-events: none !important;
              }
            \`;
            document.head.appendChild(style);

            // Remove ad elements periodically
            setInterval(() => {
              document.querySelectorAll('[class*="ad-"], [class*="popup"], [class*="overlay"]').forEach(el => {
                if (!el.closest('video') && !el.closest('[class*="player"]')) {
                  el.remove();
                }
              });
            }, 1000);
          })();
        `;

        // Try to inject (may fail due to CORS but worth trying)
        try {
          const script = iframe.contentDocument?.createElement('script');
          if (script && iframe.contentDocument) {
            script.textContent = adBlockScript;
            iframe.contentDocument.head?.appendChild(script);
          }
        } catch (e) {
          // Cross-origin restriction - expected
        }
      } catch (e) {
        console.log('Ad blocker injection limited by CORS');
      }
    };

    // Try to inject on load
    const iframe = iframeRef.current;
    iframe?.addEventListener('load', injectAdBlocker);
    
    return () => {
      iframe?.removeEventListener('load', injectAdBlocker);
    };
  }, [adBlockEnabled, iframeKey]);

  // TV details
  useEffect(() => {
    if ((movie?.media_type === 'tv' || movie?.name) && apiKey) {
      const loadDetails = async () => {
        try {
          const details = await getTVDetails(movie.id, apiKey);
          setTvDetails(details);
          if (details?.seasons?.length && !details.seasons.find(s => s.season_number === 1)) {
            const firstSeason = details.seasons.find(s => s.season_number > 0) || details.seasons[0];
            if (firstSeason) setSeason(firstSeason.season_number);
          }
        } catch (e) {
          console.error("Failed to load TV details", e);
        }
      };
      loadDetails();
    }
  }, [movie, apiKey]);

  const handleNextEpisode = () => {
    const maxEps = getEpisodesForSeason();
    if (episode < maxEps) {
      setEpisode(episode + 1);
    } else {
      setSeason(season + 1);
      setEpisode(1);
    }
  };

  const handlePrevEpisode = () => {
    if (episode > 1) {
      setEpisode(episode - 1);
    } else if (season > 1) {
      setSeason(season - 1);
      setEpisode(1);
    }
  };

  const getEpisodesForSeason = () => {
    if (!tvDetails) return 24;
    const currentSeason = tvDetails.seasons.find(s => s.season_number === season);
    return currentSeason ? currentSeason.episode_count : 24;
  };

  if (!movie) return null;

  const isTv = movie.media_type === 'tv' || !!movie.name;
  const title = movie.title || movie.name;

  const getEmbedUrl = () => {
    const tmdbId = movie.id;
    let baseUrl = '';
    
    switch (server) {
      case 'vidlink':
        baseUrl = isTv
          ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}`
          : `https://vidlink.pro/movie/${tmdbId}`;
        break;
      
      case 'vidsrc':
        baseUrl = isTv
          ? `https://vidsrc.cc/v2/embed/tv/${tmdbId}/${season}/${episode}`
          : `https://vidsrc.cc/v2/embed/movie/${tmdbId}`;
        break;
        
      case 'vidsrcto':
        baseUrl = isTv
          ? `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}`
          : `https://vidsrc.to/embed/movie/${tmdbId}`;
        break;
      
      default:
        baseUrl = `https://vidlink.pro/movie/${tmdbId}`;
    }

    // Use proxy if enabled
    if (proxyEnabled) {
      return `/bare/${encodeURIComponent(baseUrl)}`;
    }
    
    return baseUrl;
  };

  const embedSrc = getEmbedUrl();

  return createPortal(
    <div 
      ref={containerRef}
      className="fixed inset-0 z-[9999] bg-black flex flex-col w-screen h-screen overflow-hidden animate-in fade-in duration-300"
    >
      
      {/* Header Controls */}
      <div className="flex-none bg-zinc-950 border-b border-zinc-800 p-4 relative z-20 shadow-lg">
        <div className="mx-auto max-w-[1920px] flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
            
          <div className="flex items-center gap-4 w-full xl:w-auto">
            <button 
              onClick={onClose}
              className="flex-shrink-0 rounded-full bg-zinc-800 p-2 hover:bg-zinc-700 hover:text-white text-zinc-400 transition"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex flex-col">
              <h2 className="text-sm md:text-lg font-bold text-white truncate leading-tight">{title}</h2>
              {isTv && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] md:text-xs font-medium text-zinc-400">
                    S{season} E{episode}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto justify-start xl:justify-end">
            
            {isTv && (
              <div className="flex items-center gap-2 bg-zinc-900/50 p-1 rounded-lg border border-zinc-800/50">
                <button 
                  onClick={handlePrevEpisode} 
                  disabled={season === 1 && episode === 1}
                  className="p-2 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white transition disabled:opacity-50 disabled:hover:bg-transparent"
                  title="Previous Episode"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <div className="relative group">
                  <div className="absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500">
                    <Layers className="h-3 w-3" />
                  </div>
                  <select 
                    value={season}
                    onChange={(e) => { setSeason(Number(e.target.value)); setEpisode(1); }}
                    className="appearance-none bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-bold rounded-md pl-8 pr-8 py-1.5 focus:outline-none focus:border-zinc-600 focus:text-white transition cursor-pointer hover:bg-zinc-800 w-24 md:w-32"
                  >
                    {tvDetails?.seasons?.filter(s => s.season_number > 0).map(s => (
                      <option key={s.id} value={s.season_number} className="bg-zinc-900 text-white">
                        Season {s.season_number}
                      </option>
                    ))}
                    {!tvDetails && <option value="1" className="bg-zinc-900">Season 1</option>}
                  </select>
                  <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500 pointer-events-none group-hover:text-zinc-300" />
                </div>

                <div className="relative group">
                  <div className="absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500">
                    <Play className="h-3 w-3" />
                  </div>
                  <select 
                    value={episode}
                    onChange={(e) => setEpisode(Number(e.target.value))}
                    className="appearance-none bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-bold rounded-md pl-8 pr-8 py-1.5 focus:outline-none focus:border-zinc-600 focus:text-white transition cursor-pointer hover:bg-zinc-800 w-24 md:w-32"
                  >
                    {Array.from({ length: getEpisodesForSeason() }, (_, i) => i + 1).map(ep => (
                      <option key={ep} value={ep} className="bg-zinc-900 text-white">
                        Episode {ep}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500 pointer-events-none group-hover:text-zinc-300" />
                </div>

                <button 
                  onClick={handleNextEpisode} 
                  className="p-2 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white transition"
                  title="Next Episode"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="relative group">
              <div className="absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500">
                <MonitorPlay className="h-3.5 w-3.5" />
              </div>
              <select 
                value={server}
                onChange={(e) => setServer(e.target.value as ServerOption)}
                className="appearance-none bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-bold rounded-md pl-8 pr-8 py-2 focus:outline-none focus:border-zinc-600 focus:text-white transition cursor-pointer hover:bg-zinc-800 min-w-[120px]"
              >
                <option value="vidlink" className="bg-zinc-900">VidLink</option>
                <option value="vidsrc" className="bg-zinc-900">VidSrc</option>
                <option value="vidsrcto" className="bg-zinc-900">VidSrc.to</option>
              </select>
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500 pointer-events-none group-hover:text-zinc-300" />
            </div>
          </div>
        </div>
      </div>

      {/* Video Container */}
      <div className="flex-1 relative bg-black w-full h-full overflow-hidden">
        
        <div className="absolute inset-0 flex items-center justify-center z-0">
          <div className="h-10 w-10 border-4 border-zinc-800 border-t-red-600 rounded-full animate-spin"></div>
        </div>

        <iframe
          ref={iframeRef}
          key={iframeKey}
          src={proxyEnabled ? embedSrc.replace('/bare/', '') : embedSrc}
          className="absolute inset-0 w-full h-full border-0 z-10"
          allowFullScreen
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media; accelerometer; gyroscope"
          referrerPolicy="origin"
          title={`Watch ${title}`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
        />
      </div>

    </div>,
    document.body
  );
};

export default Player;
