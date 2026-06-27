import { useState, useEffect, useRef } from 'react';
import { 
  Activity, Cpu, Layers, AlertTriangle, TrendingUp, Settings, 
  ShieldAlert, DollarSign, Wifi, Wind, Thermometer, 
  Zap, CheckCircle, RefreshCw, Search, X, HelpCircle
} from 'lucide-react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';
import { Line, Bar } from 'react-chartjs-2';
import type { FogProcessedEvent, DashboardSummary, Alert, Incident, AnalyticsData } from './types';


// Register ChartJS
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

const API_BASE = 'http://localhost:8000/api';
const WS_URL = 'ws://localhost:8000/ws/live';

export default function App() {
  const [activeTab, setActiveTab] = useState<'overview' | 'grid' | 'incidents' | 'analytics' | 'control'>('overview');
  const [racks, setRacks] = useState<{ [id: string]: FogProcessedEvent }>({});
  const [selectedRackId, setSelectedRackId] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [summary, setSummary] = useState<DashboardSummary>({
    totalRacks: 0,
    healthy: 0,
    warning: 0,
    critical: 0,
    failure: 0,
    avgTemp: 0,
    avgCpu: 0,
    totalPower: 0,
    bandwidthSavedPct: 0,
    bandwidthSavedKb: 0,
    cloudCostSaved: 0,
    activeIncidents: 0,
    offlineCacheCount: 0,
    mockMode: true
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [wsConnected, setWsConnected] = useState(false);
  const [reconnectTrigger, setReconnectTrigger] = useState(0);
  const [userRole, setUserRole] = useState<'operator' | 'engineer' | 'admin' | 'manager'>('admin');
  
  // Cloud Outage & Cache Progress states
  const [cloudOutage, setCloudOutage] = useState(false);
  const [cacheFlushProgress, setCacheFlushProgress] = useState<{ sent: number; total: number } | null>(null);
  const [activeMigrations, setActiveMigrations] = useState<{ [source: string]: string[] }>({});

  // Refs for tracking counts when in standalone offline mode
  const wsRef = useRef<WebSocket | null>(null);

  // Fetch baseline static details
  useEffect(() => {
    async function fetchBaselines() {
      try {
        const [racksRes, summaryRes, alertsRes, incidentsRes, analyticsRes] = await Promise.all([
          fetch(`${API_BASE}/racks`).then(res => res.json()),
          fetch(`${API_BASE}/dashboard`).then(res => res.json()),
          fetch(`${API_BASE}/alerts`).then(res => res.json()),
          fetch(`${API_BASE}/incidents`).then(res => res.json()),
          fetch(`${API_BASE}/analytics`).then(res => res.json())
        ]);

        // Convert rack list to dictionary
        const rackMap: { [id: string]: FogProcessedEvent } = {};
        racksRes.forEach((r: FogProcessedEvent) => {
          rackMap[r.rackId] = r;
        });

        setRacks(rackMap);
        setSummary(summaryRes);
        setAlerts(alertsRes);
        setIncidents(incidentsRes);
        setAnalytics(analyticsRes);
        setCloudOutage(summaryRes.cloudOutage || false);
        setActiveMigrations(summaryRes.activeMigrations || {});
      } catch (err) {
        console.warn('API server is offline. Running in Demo Mock Mode.');
        setupDemoMockData();
      }
    }

    fetchBaselines();
    const interval = setInterval(fetchBaselines, 5000); // Poll HTTP fallback for database refreshes
    return () => clearInterval(interval);
  }, [reconnectTrigger]);

  // WebSocket Connection
  useEffect(() => {
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      console.log('Connected to Fog Node WebSocket stream');
    };

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'telemetry') {
        const eventData: FogProcessedEvent = msg.data;
        setRacks(prev => ({
          ...prev,
          [eventData.rackId]: eventData
        }));

        // Insert new alerts if any
        if (eventData.alerts.length > 0) {
          setAlerts(prev => {
            const list = [...eventData.alerts, ...prev];
            return list.slice(0, 100);
          });
        }
      } else if (msg.type === 'incident_update') {
        const updatedIncident: Incident = msg.data;
        setIncidents(prev => {
          const index = prev.findIndex(i => i.id === updatedIncident.id);
          if (index >= 0) {
            const copy = [...prev];
            copy[index] = updatedIncident;
            return copy;
          } else {
            return [updatedIncident, ...prev];
          }
        });
      } else if (msg.type === 'cloud_status') {
        setCloudOutage(msg.cloudOutage);
        setSummary(prev => ({
          ...prev,
          offlineCacheCount: msg.offlineCacheCount
        }));
      } else if (msg.type === 'cache_flush_progress') {
        setCacheFlushProgress({ sent: msg.sent, total: msg.total });
      } else if (msg.type === 'cache_flush_complete') {
        setCacheFlushProgress(null);
        setSummary(prev => ({
          ...prev,
          offlineCacheCount: msg.offlineCacheCount
        }));
      } else if (msg.type === 'workload_migration') {
        const { source, targets } = msg;
        setActiveMigrations(prev => ({
          ...prev,
          [source]: targets
        }));
        // Insert alert log for migration
        setAlerts(prev => [
          {
            rackId: source,
            timestamp: new Date().toISOString(),
            level: 'INFO',
            metric: 'migration',
            message: `Closed-Loop AI Load Balancing Active: Moving CPU operations from ${source.toUpperCase()} to ${targets.join(', ').toUpperCase()}`,
            value: 0
          },
          ...prev
        ]);
      } else if (msg.type === 'workload_migration_recover') {
        const { source } = msg;
        setActiveMigrations(prev => {
          const copy = { ...prev };
          delete copy[source];
          return copy;
        });
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      console.log('WebSocket stream closed. Reconnecting...');
      setTimeout(() => setReconnectTrigger(p => p + 1), 5000);
    };

    return () => {
      ws.close();
    };
  }, [reconnectTrigger]);

  // Demo fallback generator
  const setupDemoMockData = () => {
    const mockRacks: { [id: string]: FogProcessedEvent } = {};
    const nowStr = new Date().toISOString();
    
    // Create 100 mock racks
    for (let i = 1; i <= 100; i++) {
      const id = `rack-${String(i).padStart(3, '0')}`;
      let status: 'Healthy' | 'Warning' | 'Critical' = 'Healthy';
      let health = 95 - (i % 8);
      let temp = 20.0 + (i % 6);
      let cpu = 10.0 + (i % 40);
      let fan = 1200 + (cpu * 10);
      
      if (i === 15) {
        status = 'Critical';
        health = 38.0;
        temp = 37.5;
        cpu = 95.0;
        fan = 2900.0;
      } else if (i === 42) {
        status = 'Warning';
        health = 68.0;
        temp = 31.2;
        cpu = 82.0;
        fan = 2100.0;
      }

      mockRacks[id] = {
        rackId: id,
        timestamp: nowStr,
        healthScore: health,
        status: status,
        metrics: {
          temperature: temp,
          humidity: 42,
          cpu: cpu,
          memory: 45,
          disk: 50,
          fan: fan,
          power: 280,
          airflow: 14,
          network: 200,
          vibration: 0.04
        },
        aggregates: {
          temperature: { avg: temp, min: temp - 1, max: temp + 1, std_dev: 0.4 },
          cpu: { avg: cpu, min: cpu - 5, max: cpu + 5, std_dev: 2.1 },
          memory: { avg: 45, min: 43, max: 47, std_dev: 0.8 },
          power: { avg: 280, min: 260, max: 300, std_dev: 8.5 }
        },
        dynamicSamplingInterval: status === 'Healthy' ? 20 : (status === 'Warning' ? 10 : 5),
        isSignificant: false,
        alerts: i === 15 ? [{
          rackId: id,
          timestamp: nowStr,
          level: 'CRITICAL',
          metric: 'temperature',
          message: 'High Rack Temperature: 37.5°C',
          value: 37.5
        }] : [],
        prediction: {
          currentTemp: temp,
          predictedTemp: temp + 1.5,
          recommendation: i === 15 ? "CRITICAL: Increase HVAC flow rate or boost fan speed." : "Cooling normal.",
          urgency: i === 15 ? 'MEDIUM' : 'NONE'
        }
      };
    }

    setRacks(mockRacks);
    
    // Set mock summary
    setSummary({
      totalRacks: 100,
      healthy: 98,
      warning: 1,
      critical: 1,
      failure: 0,
      avgTemp: 23.4,
      avgCpu: 35.8,
      totalPower: 28400,
      bandwidthSavedPct: 78.4,
      bandwidthSavedKb: 450.2,
      cloudCostSaved: 1.84,
      activeIncidents: 1,
      offlineCacheCount: 0,
      mockMode: true
    });

    setAlerts([{
      rackId: 'rack-015',
      timestamp: nowStr,
      level: 'CRITICAL',
      metric: 'temperature',
      message: 'High Rack Temperature: 37.5°C',
      value: 37.5
    }]);

    setIncidents([{
      id: 'inc-demo-1',
      rackId: 'rack-015',
      timestamp: nowStr,
      metric: 'temperature',
      triggerValue: 37.5,
      status: 'ACTIVE',
      severity: 'CRITICAL',
      description: 'Rack temperature critical: 37.5°C.'
    }]);

    setAnalytics({
      labels: ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"],
      datasets: {
        temperature: [21.8, 22.0, 23.4, 25.1, 24.3, 22.8],
        cpu: [32.4, 28.5, 45.2, 58.1, 52.3, 39.4],
        power: [24000, 22000, 29000, 35000, 32000, 26000],
        efficiency: [95.1, 95.8, 92.4, 89.2, 91.1, 94.3]
      }
    });
  };

  // Fault Injector simulation
  const handleInjectFault = async (rackId: string, faultType: string) => {
    try {
      const res = await fetch(`${API_BASE}/racks/${rackId}/test-event?event_type=${faultType}`, {
        method: 'POST'
      });
      if (res.ok) {
        console.log(`Successfully injected ${faultType} into ${rackId}`);
      }
    } catch (err) {
      // Mock injector fallback for demo
      setRacks(prev => {
        const copy = { ...prev };
        const rack = copy[rackId];
        if (rack) {
          const nowStr = new Date().toISOString();
          if (faultType === 'cpu_spike') {
            rack.metrics.cpu = 98.4;
            rack.healthScore = 32.5;
            rack.status = 'Critical';
            rack.alerts.push({
              rackId,
              timestamp: nowStr,
              level: 'CRITICAL',
              metric: 'cpu',
              message: 'CPU Saturation: 98.4%',
              value: 98.4
            });
            rack.prediction = {
              currentTemp: rack.metrics.temperature,
              predictedTemp: rack.metrics.temperature + 4.2,
              recommendation: 'CRITICAL: Increase fan RPM or migrate workloads.',
              urgency: 'MEDIUM'
            };
          } else if (faultType === 'fan_failure') {
            rack.metrics.fan = 0.0;
            rack.healthScore = 22.0;
            rack.status = 'Failure';
            rack.alerts.push({
              rackId,
              timestamp: nowStr,
              level: 'EMERGENCY',
              metric: 'fan',
              message: 'Critical Fan Stoppage Detected!',
              value: 0
            });
            rack.prediction = {
              currentTemp: rack.metrics.temperature,
              predictedTemp: rack.metrics.temperature + 8.5,
              recommendation: 'EMERGENCY: Maximize air registers, schedule physical repair.',
              urgency: 'HIGH'
            };
          } else if (faultType === 'temp_spike') {
            rack.metrics.temperature = 42.1;
            rack.healthScore = 15.0;
            rack.status = 'Failure';
            rack.alerts.push({
              rackId,
              timestamp: nowStr,
              level: 'EMERGENCY',
              metric: 'temperature',
              message: 'Critical Overheating: 42.1°C exceeds safe limits!',
              value: 42.1
            });
            rack.prediction = {
              currentTemp: 42.1,
              predictedTemp: 46.5,
              recommendation: 'EMERGENCY: Initiate server load shutdowns.',
              urgency: 'HIGH'
            };
          } else if (faultType === 'recover') {
            rack.metrics.cpu = 20.0;
            rack.metrics.fan = 1200.0;
            rack.metrics.temperature = 22.0;
            rack.healthScore = 98.0;
            rack.status = 'Healthy';
            rack.alerts = [];
            rack.prediction = undefined;
          }
        }
        return copy;
      });
    }
  };

  // Toggle Cloud Outage Link
  const handleToggleCloudOutage = async () => {
    try {
      const res = await fetch(`${API_BASE}/cloud/toggle-outage`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setCloudOutage(data.cloudOutage);
      }
    } catch (err) {
      setCloudOutage(prev => {
        const next = !prev;
        if (!next) {
          // Simulate gradual sync locally if API fails
          setCacheFlushProgress({ sent: 0, total: 10 });
          let sent = 0;
          const intv = setInterval(() => {
            sent += 1;
            setCacheFlushProgress({ sent, total: 10 });
            if (sent >= 10) {
              clearInterval(intv);
              setCacheFlushProgress(null);
            }
          }, 200);
        }
        return next;
      });
    }
  };

  // Acknowledge incident
  const handleAcknowledgeIncident = async (id: string) => {
    try {
      const res = await fetch(`${API_BASE}/incidents/${id}/acknowledge`, { method: 'POST' });
      if (res.ok) {
        const updated = await res.json();
        setIncidents(prev => prev.map(inc => inc.id === id ? updated : inc));
      }
    } catch (err) {
      setIncidents(prev => prev.map(inc => inc.id === id ? { ...inc, status: 'ACKNOWLEDGED' } : inc));
    }
  };

  // Resolve incident
  const handleResolveIncident = async (id: string) => {
    try {
      const res = await fetch(`${API_BASE}/incidents/${id}/resolve`, { method: 'POST' });
      if (res.ok) {
        const updated = await res.json();
        setIncidents(prev => prev.map(inc => inc.id === id ? updated : inc));
      }
    } catch (err) {
      setIncidents(prev => prev.map(inc => inc.id === id ? { ...inc, status: 'RESOLVED' } : inc));
    }
  };

  const selectedRack = selectedRackId ? racks[selectedRackId] : null;

  // Chart configuration
  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0d1426',
        titleColor: '#e2e8f0',
        bodyColor: '#e2e8f0',
        borderColor: 'rgba(6,182,212,0.3)',
        borderWidth: 1
      }
    },
    scales: {
      x: { grid: { display: false }, ticks: { color: '#64748b' } },
      y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#64748b' } }
    }
  };

  const lineChartData = analytics ? {
    labels: analytics.labels,
    datasets: [
      {
        label: 'Temp (°C)',
        data: analytics.datasets.temperature,
        borderColor: '#f97316',
        backgroundColor: 'rgba(249, 115, 22, 0.1)',
        fill: true,
        tension: 0.4
      },
      {
        label: 'CPU (%)',
        data: analytics.datasets.cpu,
        borderColor: '#06b6d4',
        backgroundColor: 'rgba(6, 182, 212, 0.1)',
        fill: true,
        tension: 0.4
      }
    ]
  } : null;

  // Helper to render 2D layout map of the server room
  const renderFloorMap = () => {
    const rows = [];
    const serverRowMapping = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13];
    
    for (let r = 0; r < 14; r++) {
      if (r === 2 || r === 5 || r === 8 || r === 11) {
        // Cold aisle walkway row
        rows.push(
          <div key={`walk-${r}`} className="col-span-10 bg-cyan-950/15 border border-cyan-500/5 rounded-lg py-1.5 flex items-center justify-center text-[8px] font-mono tracking-widest text-cyan-400/50 select-none uppercase">
            ❄️ Cold Aisle HVAC Flow Zone (Zone-{Math.ceil(r/3)}) ❄️
          </div>
        );
      } else {
        const sRowIdx = serverRowMapping.indexOf(r);
        const startIdx = sRowIdx * 10;
        const rackRow = [];
        
        for (let c = 0; c < 10; c++) {
          const rackIdx = startIdx + c;
          const rackId = `rack-${String(rackIdx + 1).padStart(3, '0')}`;
          const rack = racks[rackId];
          
          if (!rack) {
            rackRow.push(
              <div key={`empty-${c}`} className="aspect-square w-full bg-slate-900/10 border border-white/2 rounded-xl opacity-20"></div>
            );
            continue;
          }
          
          // Check if this matches search and status filters
          const matchesSearch = rack.rackId.toLowerCase().includes(searchQuery.toLowerCase());
          const matchesStatus = statusFilter === 'ALL' || rack.status.toUpperCase() === statusFilter;
          const isFilteredOut = !matchesSearch || !matchesStatus;

          const isSelected = selectedRackId === rack.rackId;
          const isMigrationSource = activeMigrations[rack.rackId] !== undefined;
          const isMigrationTarget = Object.values(activeMigrations).some(targets => targets.includes(rack.rackId));
          
          rackRow.push(
            <button
              key={rack.rackId}
              onClick={() => setSelectedRackId(rack.rackId)}
              className={`relative group aspect-square flex flex-col justify-between p-1.5 rounded-xl border transition-all duration-300 cursor-pointer ${
                isFilteredOut ? 'opacity-15 hover:opacity-50' : ''
              } ${
                isSelected ? 'border-cyan-400 bg-cyan-950/30 shadow-cyan-400/5 scale-102 z-10' : 'border-white/5 bg-slate-900/40'
              } ${
                isMigrationSource ? 'border-red-500 bg-red-950/20 shadow-red-500/10 animate-pulse' : ''
              } ${
                isMigrationTarget ? 'border-cyan-500 bg-cyan-950/20 shadow-cyan-500/10' : ''
              }`}
            >
              <div className="flex justify-between items-center w-full">
                <span className="text-[7.5px] font-mono font-bold text-slate-500">{rack.rackId.replace('rack-', 'R')}</span>
                <span className={`h-1.5 w-1.5 rounded-full ${
                  rack.status === 'Healthy' ? 'bg-emerald-500 glow-healthy' :
                  (rack.status === 'Warning' ? 'bg-amber-500 glow-warning' : 'bg-red-500 glow-critical')
                }`}></span>
              </div>
              
              <div className="flex flex-col items-center justify-center flex-1 my-0.5">
                {isMigrationSource ? (
                  <AlertTriangle className="h-4 w-4 text-red-500 animate-bounce" />
                ) : isMigrationTarget ? (
                  <RefreshCw className="h-3.5 w-3.5 text-cyan-400 animate-spin" />
                ) : (
                  <span className="text-[10px] font-mono font-bold text-slate-200">{rack.metrics.temperature.toFixed(0)}°</span>
                )}
              </div>
              
              <div className="w-full text-center">
                <span className="text-[8px] text-slate-500 font-mono">H:{rack.healthScore.toFixed(0)}</span>
              </div>
            </button>
          );
        }
        
        rows.push(
          <div key={`server-row-${r}`} className="grid grid-cols-10 gap-2 col-span-10">
            {rackRow}
          </div>
        );
      }
    }
    
    return rows;
  };

  return (
    <div className="min-h-screen flex flex-col font-sans bg-slate-950/20">
      
      {/* Top Header */}
      <header className="glass-panel sticky top-0 z-50 border-b border-white/5 py-4 px-6 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="relative">
            <Activity className="h-8 w-8 text-cyan-400 stroke-[2]" />
            <span className="absolute -top-1 -right-1 h-3 w-3 bg-emerald-500 rounded-full border-2 border-slate-900 glow-healthy animate-ping"></span>
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-wider bg-gradient-to-r from-cyan-400 to-indigo-400 bg-clip-text text-transparent">EDGECOOL AI</h1>
            <p className="text-[10px] text-slate-400 font-mono tracking-widest uppercase">Smart Data Center rack predictive cooling</p>
          </div>
        </div>

        {/* Role Selector */}
        <div className="flex items-center gap-2 bg-slate-900/60 border border-white/10 px-3 py-1.5 rounded-lg">
          <span className="text-[10px] text-slate-500 font-mono uppercase font-bold">Active Role:</span>
          <select
            value={userRole}
            onChange={(e) => setUserRole(e.target.value as any)}
            className="bg-transparent text-xs font-mono font-bold text-cyan-400 focus:outline-none cursor-pointer"
          >
            <option value="admin">Administrator</option>
            <option value="operator">Operator (Read-Only)</option>
            <option value="engineer">Maintenance Engineer</option>
            <option value="manager">Infrastructure Manager</option>
          </select>
        </div>

        {/* Cloud Outage Emulator */}
        <button
          onClick={handleToggleCloudOutage}
          className={`flex items-center gap-2 border px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${
            cloudOutage 
              ? 'bg-red-950/40 text-red-400 border-red-500/30 glow-critical animate-pulse' 
              : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-white/10'
          }`}
        >
          <Wifi className="h-4 w-4" />
          <span>{cloudOutage ? 'AWS LINK: OFFLINE' : 'AWS LINK: ONLINE'}</span>
        </button>

        {/* Network State */}
        <div className="flex items-center gap-4 text-xs font-mono">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${wsConnected ? 'bg-cyan-500 glow-cyan animate-pulse' : 'bg-rose-500 glow-critical'}`}></span>
            <span className="text-slate-300">Fog Stream: {wsConnected ? 'ONLINE' : 'OFFLINE'}</span>
          </div>
          <div className="h-4 w-px bg-white/10"></div>
          <div className="flex items-center gap-2">
            <Wifi className={`h-4 w-4 ${summary.mockMode ? 'text-amber-400' : 'text-emerald-400'}`} />
            <span className="text-slate-300">AWS Integration: {summary.mockMode ? 'MOCK MODE' : 'SQS ACTIVE'}</span>
          </div>
          {summary.offlineCacheCount > 0 && (
            <div className="bg-rose-950/50 border border-rose-500/30 px-2 py-0.5 rounded text-rose-300 animate-pulse">
              Cached: {summary.offlineCacheCount} events
            </div>
          )}
        </div>
      </header>

      {/* Cloud Outage Re-sync Progress Banner */}
      {cacheFlushProgress && (
        <div className="bg-cyan-950/55 border-b border-cyan-500/20 py-2 px-6 flex justify-between items-center text-xs font-mono text-cyan-400 animate-pulse shrink-0">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span>Re-synchronizing Local Cache with AWS SQS: {cacheFlushProgress.sent} / {cacheFlushProgress.total} events uploaded</span>
          </div>
          <div className="w-48 bg-slate-950 rounded-full h-1.5 overflow-hidden border border-white/5">
            <div 
              className="bg-cyan-400 h-full rounded-full transition-all duration-200" 
              style={{ width: `${(cacheFlushProgress.sent / cacheFlushProgress.total) * 100}%` }}
            ></div>
          </div>
        </div>
      )}

      {/* Cloud Link Broken Status Banner */}
      {cloudOutage && !cacheFlushProgress && (
        <div className="bg-red-950/40 border-b border-red-500/20 py-2 px-6 flex items-center gap-2 text-xs font-mono text-red-400 animate-pulse shrink-0">
          <ShieldAlert className="h-4 w-4 text-red-500" />
          <span>AWS WAN INTERNET CONNECTION INTERRUPTED — Edge Cool Fog Node Caching Telemetry locally ({summary.offlineCacheCount} files queued)</span>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        
        {/* Navigation Sidebar */}
        <aside className="w-64 border-r border-white/5 py-6 px-4 flex flex-col justify-between gap-6 bg-slate-950/30">
          <div className="flex flex-col gap-2">
            <button 
              onClick={() => setActiveTab('overview')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm transition-all duration-200 hover:bg-white/5 ${activeTab === 'overview' ? 'bg-cyan-950/45 text-cyan-400 border-l-2 border-cyan-400' : 'text-slate-400'}`}
            >
              <Activity className="h-4 w-4" />
              <span>Overview</span>
            </button>
            <button 
              onClick={() => setActiveTab('grid')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm transition-all duration-200 hover:bg-white/5 ${activeTab === 'grid' ? 'bg-cyan-950/45 text-cyan-400 border-l-2 border-cyan-400' : 'text-slate-400'}`}
            >
              <Layers className="h-4 w-4" />
              <span>Rack Grid</span>
            </button>
            <button 
              onClick={() => setActiveTab('incidents')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm transition-all duration-200 hover:bg-white/5 ${activeTab === 'incidents' ? 'bg-cyan-950/45 text-cyan-400 border-l-2 border-cyan-400' : 'text-slate-400'}`}
            >
              <ShieldAlert className="h-4 w-4" />
              <div className="flex justify-between w-full items-center">
                <span>Incident Console</span>
                {summary.activeIncidents > 0 && (
                  <span className="bg-red-950 text-red-400 border border-red-500/20 text-[10px] px-2 py-0.2 rounded-full font-mono font-bold animate-pulse">
                    {summary.activeIncidents}
                  </span>
                )}
              </div>
            </button>
            <button 
              onClick={() => setActiveTab('analytics')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm transition-all duration-200 hover:bg-white/5 ${activeTab === 'analytics' ? 'bg-cyan-950/45 text-cyan-400 border-l-2 border-cyan-400' : 'text-slate-400'}`}
            >
              <TrendingUp className="h-4 w-4" />
              <span>Analytics</span>
            </button>
            <button 
              onClick={() => setActiveTab('control')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm transition-all duration-200 hover:bg-white/5 ${activeTab === 'control' ? 'bg-cyan-950/45 text-cyan-400 border-l-2 border-cyan-400' : 'text-slate-400'}`}
            >
              <Settings className="h-4 w-4" />
              <span>Fault Injector</span>
            </button>
          </div>
          
          <div className="glass-panel p-4 rounded-xl flex flex-col gap-2">
            <h3 className="text-xs font-bold text-slate-400 font-mono tracking-widest uppercase">FOG NODE EFFICIENCY</h3>
            <div className="flex flex-col gap-1 mt-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-500">SQS Bandwidth Saved:</span>
                <span className="text-emerald-400 font-bold font-mono">{summary.bandwidthSavedPct}%</span>
              </div>
              <div className="w-full bg-slate-900 rounded-full h-1.5 overflow-hidden border border-white/5">
                <div 
                  className="bg-gradient-to-r from-emerald-500 to-cyan-500 h-full rounded-full transition-all duration-500" 
                  style={{ width: `${summary.bandwidthSavedPct}%` }}
                ></div>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Saved {summary.bandwidthSavedKb} KB of traffic.
              </p>
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 p-6 overflow-y-auto">
          
          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="flex flex-col gap-6">
              
              {/* KPI Cards */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="glass-panel p-5 rounded-2xl flex items-center justify-between relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 opacity-5">
                    <Layers className="h-16 w-16" />
                  </div>
                  <div>
                    <p className="text-xs font-mono text-slate-400 uppercase tracking-widest">Total Monitored Racks</p>
                    <h2 className="text-3xl font-bold mt-2 font-mono text-slate-100">{summary.totalRacks}</h2>
                    <p className="text-[10px] text-slate-500 mt-1">Active virtual IoT nodes</p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-indigo-950/50 flex items-center justify-center border border-indigo-500/20 text-indigo-400">
                    <Layers className="h-5 w-5" />
                  </div>
                </div>

                <div className="glass-panel p-5 rounded-2xl flex items-center justify-between relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 opacity-5">
                    <Thermometer className="h-16 w-16" />
                  </div>
                  <div>
                    <p className="text-xs font-mono text-slate-400 uppercase tracking-widest">Average Temperature</p>
                    <h2 className="text-3xl font-bold mt-2 font-mono text-orange-400">{summary.avgTemp}°C</h2>
                    <p className="text-[10px] text-slate-500 mt-1">Recommended target: 20-25°C</p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-orange-950/50 flex items-center justify-center border border-orange-500/20 text-orange-400">
                    <Thermometer className="h-5 w-5" />
                  </div>
                </div>

                <div className="glass-panel p-5 rounded-2xl flex items-center justify-between relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 opacity-5">
                    <Cpu className="h-16 w-16" />
                  </div>
                  <div>
                    <p className="text-xs font-mono text-slate-400 uppercase tracking-widest">Average CPU Load</p>
                    <h2 className="text-3xl font-bold mt-2 font-mono text-cyan-400">{summary.avgCpu}%</h2>
                    <p className="text-[10px] text-slate-500 mt-1">Balanced workload spread</p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-cyan-950/50 flex items-center justify-center border border-cyan-500/20 text-cyan-400">
                    <Cpu className="h-5 w-5" />
                  </div>
                </div>

                <div className="glass-panel p-5 rounded-2xl flex items-center justify-between relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 opacity-5">
                    <DollarSign className="h-16 w-16" />
                  </div>
                  <div>
                    <p className="text-xs font-mono text-slate-400 uppercase tracking-widest">Estimated AWS Savings</p>
                    <h2 className="text-3xl font-bold mt-2 font-mono text-emerald-400">${summary.cloudCostSaved.toFixed(3)}</h2>
                    <p className="text-[10px] text-emerald-500 mt-1">Via local edge filtering</p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-emerald-950/50 flex items-center justify-center border border-emerald-500/20 text-emerald-400">
                    <DollarSign className="h-5 w-5" />
                  </div>
                </div>
              </div>

              {/* Status Grid Overview & Alerts */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Status distribution */}
                <div className="glass-panel p-5 rounded-2xl flex flex-col gap-4">
                  <h3 className="text-sm font-bold text-slate-300 font-mono tracking-widest uppercase">Rack Health Summary</h3>
                  
                  <div className="flex flex-col gap-3 mt-2">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 glow-healthy"></span>
                        <span className="text-xs text-slate-400 font-mono">HEALTHY</span>
                      </div>
                      <span className="text-sm font-bold font-mono">{summary.healthy} / {summary.totalRacks}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-amber-500 glow-warning"></span>
                        <span className="text-xs text-slate-400 font-mono">WARNING</span>
                      </div>
                      <span className="text-sm font-bold font-mono text-amber-400">{summary.warning}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-red-500 glow-critical"></span>
                        <span className="text-xs text-slate-400 font-mono">CRITICAL</span>
                      </div>
                      <span className="text-sm font-bold font-mono text-red-400">{summary.critical}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-rose-600 glow-failure"></span>
                        <span className="text-xs text-slate-400 font-mono">FAILURE / ALARMS</span>
                      </div>
                      <span className="text-sm font-bold font-mono text-rose-500">{summary.failure}</span>
                    </div>
                  </div>

                  <div className="border-t border-white/5 pt-4 mt-2">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Total Power Load:</span>
                      <span className="text-slate-200 font-mono font-bold">{summary.totalPower} W</span>
                    </div>
                  </div>
                </div>

                {/* Alerts list */}
                <div className="glass-panel p-5 rounded-2xl col-span-2 flex flex-col gap-4">
                  <div className="flex justify-between items-center">
                    <h3 className="text-sm font-bold text-slate-300 font-mono tracking-widest uppercase">Active Log Feed</h3>
                    <span className="text-[10px] bg-slate-900 border border-white/5 text-slate-400 px-2 py-0.5 rounded font-mono font-bold">
                      实时 Live
                    </span>
                  </div>

                  <div className="flex flex-col gap-2 overflow-y-auto max-h-[190px] pr-2">
                    {alerts.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-slate-500 gap-2">
                        <CheckCircle className="h-8 w-8 text-slate-600 stroke-[1.5]" />
                        <span className="text-xs">No active anomalies detected</span>
                      </div>
                    ) : (
                      alerts.map((alert, idx) => (
                        <div key={idx} className="flex items-start gap-3 p-3 bg-white/2 border border-white/5 rounded-lg text-xs hover:bg-white/5 transition-all">
                          <span className={`px-2 py-0.5 rounded text-[9px] font-bold tracking-wider font-mono ${
                            alert.level === 'EMERGENCY' ? 'bg-red-950 text-red-400 border border-red-500/20' : 
                            (alert.level === 'CRITICAL' ? 'bg-orange-950 text-orange-400 border border-orange-500/20' : 'bg-amber-950 text-amber-400 border border-amber-500/20')
                          }`}>
                            {alert.level}
                          </span>
                          <div className="flex-1">
                            <p className="text-slate-300 font-medium">{alert.message}</p>
                            <div className="flex gap-2 text-[10px] text-slate-500 mt-1 font-mono">
                              <span>Rack: {alert.rackId}</span>
                              <span>•</span>
                              <span>Time: {new Date(alert.timestamp).toLocaleTimeString()}</span>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

              </div>

              {/* Dynamic Map Mini View */}
              <div className="glass-panel p-5 rounded-2xl">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-sm font-bold text-slate-300 font-mono tracking-widest uppercase">Quick Server Room Grid</h3>
                  <button 
                    onClick={() => setActiveTab('grid')}
                    className="text-xs text-cyan-400 hover:text-cyan-300 font-bold transition-all"
                  >
                    View Room Heat Map &rarr;
                  </button>
                </div>
                
                <div className="grid grid-cols-10 md:grid-cols-20 gap-1.5 overflow-x-auto max-h-[140px] p-2 bg-slate-950/40 rounded-xl border border-white/5">
                  {Object.values(racks).map((rack) => (
                    <button
                      key={rack.rackId}
                      onClick={() => {
                        setSelectedRackId(rack.rackId);
                        setActiveTab('grid');
                      }}
                      title={`${rack.rackId}: Health ${rack.healthScore}%`}
                      className={`aspect-square w-full rounded border flex items-center justify-center text-[8px] font-mono transition-all duration-300 hover:scale-115 hover:z-10 ${
                        rack.status === 'Healthy' ? 'bg-emerald-950/65 border-emerald-500/20 text-emerald-400' :
                        (rack.status === 'Warning' ? 'bg-amber-950/65 border-amber-500/20 text-amber-400' : 'bg-red-950/65 border-red-500/20 text-red-400')
                      }`}
                    >
                      {rack.rackId.replace('rack-', '')}
                    </button>
                  ))}
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: RACK GRID / DETAILS */}
          {activeTab === 'grid' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              
              {/* Rack List & Grid */}
              <div className="lg:col-span-2 flex flex-col gap-4">
                
                {/* Filter and Search */}
                <div className="glass-panel p-4 rounded-2xl flex flex-col md:flex-row gap-3 justify-between items-center">
                  <div className="relative w-full md:w-72">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <input 
                      type="text"
                      placeholder="Search rack ID..."
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-4 py-2 text-xs bg-slate-900 border border-white/10 rounded-lg text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-all"
                    />
                  </div>

                  <div className="flex gap-1 bg-slate-900/50 p-1 border border-white/5 rounded-lg">
                    {['ALL', 'HEALTHY', 'WARNING', 'CRITICAL'].map((f) => (
                      <button
                        key={f}
                        onClick={() => setStatusFilter(f)}
                        className={`px-3 py-1.5 rounded-md text-[10px] font-mono font-bold tracking-wider transition-all ${
                          statusFilter === f ? 'bg-cyan-950 text-cyan-400 border border-cyan-500/20' : 'text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 2D Server Floor Map Layout */}
                <div className="glass-panel p-5 rounded-2xl bg-slate-950/20 flex-1 min-h-[450px] overflow-y-auto">
                  <div className="flex flex-col gap-3 max-w-[650px] mx-auto">
                    {renderFloorMap()}
                  </div>
                </div>

                {/* Active Workload Migrations Drawer */}
                {Object.keys(activeMigrations).length > 0 && (
                  <div className="bg-cyan-950/20 border border-cyan-500/20 p-4 rounded-xl flex flex-col gap-3">
                    <div className="flex items-center gap-2 text-cyan-400 font-mono text-xs font-bold uppercase tracking-wider">
                      <Activity className="h-4.5 w-4.5 text-cyan-400 stroke-[2] animate-pulse" />
                      <span>Active Closed-Loop AI Load Migrations</span>
                    </div>
                    
                    <div className="flex flex-col gap-2">
                      {Object.keys(activeMigrations).map((source) => (
                        <div key={source} className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-white/2 border border-white/5 p-3 rounded-lg text-xs font-mono">
                          <div className="flex items-center gap-2">
                            <span className="text-red-400 font-bold">{source.toUpperCase()}</span>
                            <span className="text-slate-500">&rarr;</span>
                            <span className="text-cyan-400 font-bold">{activeMigrations[source].join(', ').toUpperCase()}</span>
                          </div>
                          <span className="text-slate-400 mt-1 sm:mt-0">
                            Shifting <strong className="text-cyan-400">45% CPU load</strong> to reduce thermal stress.
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              </div>

              {/* Selected Rack Panel Details */}
              <div className="glass-panel p-5 rounded-2xl flex flex-col gap-4">
                {selectedRack ? (
                  <div className="flex flex-col gap-4">
                    
                    {/* Header */}
                    <div className="flex justify-between items-center border-b border-white/5 pb-3">
                      <div>
                        <h3 className="text-base font-bold text-slate-200 font-mono">{selectedRack.rackId.toUpperCase()}</h3>
                        <p className="text-[10px] text-slate-500 font-mono">Last Reading: {new Date(selectedRack.timestamp).toLocaleTimeString()}</p>
                      </div>
                      <button 
                        onClick={() => setSelectedRackId(null)}
                        className="text-slate-500 hover:text-slate-300"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Health dial */}
                    <div className="flex items-center gap-4 bg-white/2 border border-white/5 p-4 rounded-xl">
                      <div className="relative h-16 w-16 flex items-center justify-center">
                        <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                          <path
                            className="text-slate-800"
                            strokeWidth="3.5"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                          <path
                            className={`transition-all duration-500 ${
                              selectedRack.status === 'Healthy' ? 'text-emerald-500' : 
                              (selectedRack.status === 'Warning' ? 'text-amber-500' : 'text-red-500')
                            }`}
                            strokeDasharray={`${selectedRack.healthScore}, 100`}
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                        </svg>
                        <span className="absolute text-xs font-mono font-bold text-slate-100">{selectedRack.healthScore}</span>
                      </div>

                      <div className="flex-1">
                        <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Rack Status</span>
                        <div className="flex items-center gap-2 mt-1">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            selectedRack.status === 'Healthy' ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/20' : 
                            (selectedRack.status === 'Warning' ? 'bg-amber-950 text-amber-400 border border-amber-500/20' : 'bg-red-950 text-red-400 border border-red-500/20')
                          }`}>
                            {selectedRack.status}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">Tck: {selectedRack.dynamicSamplingInterval}s</span>
                        </div>
                      </div>
                    </div>

                    {/* Telemetry Metrics */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-slate-900/40 border border-white/5 p-3 rounded-xl flex flex-col gap-1">
                        <div className="flex justify-between items-center text-slate-500">
                          <span className="text-[10px] font-mono">Temperature</span>
                          <Thermometer className="h-3.5 w-3.5" />
                        </div>
                        <span className="text-base font-bold font-mono text-slate-200 mt-1">{selectedRack.metrics.temperature}°C</span>
                        <span className="text-[9px] text-slate-500 font-mono">Avg: {selectedRack.aggregates.temperature.avg}°C</span>
                      </div>

                      <div className="bg-slate-900/40 border border-white/5 p-3 rounded-xl flex flex-col gap-1">
                        <div className="flex justify-between items-center text-slate-500">
                          <span className="text-[10px] font-mono">CPU Usage</span>
                          <Cpu className="h-3.5 w-3.5" />
                        </div>
                        <span className="text-base font-bold font-mono text-slate-200 mt-1">{selectedRack.metrics.cpu}%</span>
                        <span className="text-[9px] text-slate-500 font-mono">Avg: {selectedRack.aggregates.cpu.avg}%</span>
                      </div>

                      <div className="bg-slate-900/40 border border-white/5 p-3 rounded-xl flex flex-col gap-1">
                        <div className="flex justify-between items-center text-slate-500">
                          <span className="text-[10px] font-mono">Fan Speed</span>
                          <Wind className="h-3.5 w-3.5" />
                        </div>
                        <span className="text-base font-bold font-mono text-slate-200 mt-1">{selectedRack.metrics.fan} RPM</span>
                        <span className="text-[9px] text-slate-500 font-mono">Flow: {selectedRack.metrics.airflow} CFM</span>
                      </div>

                      <div className="bg-slate-900/40 border border-white/5 p-3 rounded-xl flex flex-col gap-1">
                        <div className="flex justify-between items-center text-slate-500">
                          <span className="text-[10px] font-mono">Power Usage</span>
                          <Zap className="h-3.5 w-3.5" />
                        </div>
                        <span className="text-base font-bold font-mono text-slate-200 mt-1">{selectedRack.metrics.power} W</span>
                        <span className="text-[9px] text-slate-500 font-mono">Avg: {selectedRack.aggregates.power.avg} W</span>
                      </div>
                    </div>

                    {/* Predictive Cooling */}
                    {selectedRack.prediction && (
                      <div className="bg-cyan-950/20 border border-cyan-500/20 p-4 rounded-xl flex flex-col gap-2 mt-1">
                        <div className="flex justify-between items-center">
                          <h4 className="text-xs font-bold text-cyan-400 font-mono tracking-widest uppercase">Predictive Cooling AI</h4>
                          <span className={`px-2 py-0.5 rounded text-[8px] font-bold ${
                            selectedRack.prediction.urgency === 'HIGH' ? 'bg-red-950 text-red-400 border border-red-500/20' : 
                            (selectedRack.prediction.urgency === 'MEDIUM' ? 'bg-amber-950 text-amber-400 border border-amber-500/20' : 'bg-slate-900 text-slate-400')
                          }`}>
                            Urgency: {selectedRack.prediction.urgency}
                          </span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-300 font-mono mt-1">
                          <span>Current Temp: {selectedRack.prediction.currentTemp}°C</span>
                          <span>Predicted (1m): <strong className={selectedRack.prediction.predictedTemp > 35 ? 'text-red-400' : 'text-cyan-400'}>{selectedRack.prediction.predictedTemp}°C</strong></span>
                        </div>
                        <p className="text-xs text-slate-400 border-t border-cyan-500/10 pt-2 mt-1">
                          <strong>AI Suggests:</strong> {selectedRack.prediction.recommendation}
                        </p>
                      </div>
                    )}

                    {/* Physical Anomaly status */}
                    <div className="bg-slate-900/40 border border-white/5 p-3 rounded-xl flex flex-col gap-2">
                      <h4 className="text-xs font-bold text-slate-400 font-mono uppercase tracking-widest">Other Physicals</h4>
                      <div className="flex justify-between text-xs font-mono">
                        <span className="text-slate-500">Humidity:</span>
                        <span className="text-slate-300">{selectedRack.metrics.humidity}%</span>
                      </div>
                      <div className="flex justify-between text-xs font-mono">
                        <span className="text-slate-500">Vibration:</span>
                        <span className={`text-slate-300 ${selectedRack.metrics.vibration > 0.4 ? 'text-red-400 font-bold' : ''}`}>{selectedRack.metrics.vibration} G</span>
                      </div>
                      <div className="flex justify-between text-xs font-mono">
                        <span className="text-slate-500">Disk space:</span>
                        <span className="text-slate-300">{selectedRack.metrics.disk}%</span>
                      </div>
                    </div>

                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
                    <HelpCircle className="h-10 w-10 text-slate-700 stroke-[1.5]" />
                    <p className="text-xs text-center px-4">Select a rack from the grid to view live status details, predictions, and analytics.</p>
                  </div>
                )}
              </div>

            </div>
          )}

          {/* TAB 3: INCIDENTS CONSOLE */}
          {activeTab === 'incidents' && (
            <div className="glass-panel p-6 rounded-2xl flex flex-col gap-6">
              
              <div className="flex justify-between items-center border-b border-white/5 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-200 font-mono tracking-wider">Incident Console</h2>
                  <p className="text-xs text-slate-500 font-mono">Real-time AWS alerts requiring operator action.</p>
                </div>
              </div>

              {incidents.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
                  <CheckCircle className="h-12 w-12 text-slate-700 stroke-[1.5]" />
                  <span className="text-sm">Data center running clear. No incidents open.</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono text-slate-300">
                    <thead>
                      <tr className="border-b border-white/10 text-slate-500 uppercase tracking-widest text-[10px]">
                        <th className="py-3 px-4">ID</th>
                        <th className="py-3 px-4">Rack ID</th>
                        <th className="py-3 px-4">Severity</th>
                        <th className="py-3 px-4">Trigger metric</th>
                        <th className="py-3 px-4">Description</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incidents.map((inc) => (
                        <tr key={inc.id} className="border-b border-white/5 hover:bg-white/2 transition-colors">
                          <td className="py-3.5 px-4 font-bold text-cyan-400">{inc.id}</td>
                          <td className="py-3.5 px-4 text-slate-200">{inc.rackId}</td>
                          <td className="py-3.5 px-4">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              inc.severity === 'EMERGENCY' ? 'bg-red-950 text-red-400 border border-red-500/20' : 'bg-orange-950 text-orange-400 border border-orange-500/20'
                            }`}>
                              {inc.severity}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-slate-400">{inc.metric} ({inc.triggerValue})</td>
                          <td className="py-3.5 px-4 text-slate-300 max-w-[250px] truncate">{inc.description}</td>
                          <td className="py-3.5 px-4">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              inc.status === 'ACTIVE' ? 'bg-red-900/40 text-red-400' :
                              (inc.status === 'ACKNOWLEDGED' ? 'bg-amber-900/40 text-amber-400' : 'bg-emerald-900/40 text-emerald-400')
                            }`}>
                              {inc.status}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {inc.status === 'ACTIVE' && (
                              <button
                                onClick={() => handleAcknowledgeIncident(inc.id)}
                                disabled={userRole !== 'admin' && userRole !== 'engineer'}
                                className="bg-amber-950/80 hover:bg-amber-900 text-amber-400 border border-amber-500/20 px-2 py-1 rounded text-[10px] font-bold mr-2 transition-all disabled:opacity-30 disabled:pointer-events-none"
                              >
                                Acknowledge
                              </button>
                            )}
                            {inc.status !== 'RESOLVED' && (
                              <button
                                onClick={() => handleResolveIncident(inc.id)}
                                disabled={userRole !== 'admin' && userRole !== 'engineer'}
                                className="bg-emerald-950/80 hover:bg-emerald-900 text-emerald-400 border border-emerald-500/20 px-2 py-1 rounded text-[10px] font-bold transition-all disabled:opacity-30 disabled:pointer-events-none"
                              >
                                Resolve
                              </button>
                            )}
                            {inc.status === 'RESOLVED' && (
                              <span className="text-slate-500 italic text-[10px]">Closed</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

            </div>
          )}

          {/* TAB 4: HISTORICAL ANALYTICS */}
          {activeTab === 'analytics' && (
            <div className="flex flex-col gap-6">
              
              {/* Analytics Header */}
              <div className="glass-panel p-5 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-200 font-mono tracking-wider">Cloud Historical Analytics</h2>
                  <p className="text-xs text-slate-500 font-mono">Consolidated metrics from DynamoDB / S3 logs.</p>
                </div>
                
                <div className="flex gap-2">
                  <button className="bg-slate-900 border border-white/5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold text-slate-400 hover:text-slate-200 transition-all">
                    Export S3 CSV
                  </button>
                  <button className="bg-slate-900 border border-white/5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold text-slate-400 hover:text-slate-200 transition-all">
                    Export S3 PDF Report
                  </button>
                </div>
              </div>

              {/* Chart grids */}
              {lineChartData ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  
                  {/* Line Chart */}
                  <div className="glass-panel p-5 rounded-2xl flex flex-col gap-3">
                    <h3 className="text-xs font-bold text-slate-400 font-mono tracking-widest uppercase">Telemetry Profiles (24h)</h3>
                    <div className="h-64 relative mt-2">
                      <Line data={lineChartData} options={chartOptions} />
                    </div>
                  </div>

                  {/* Energy Usage bar */}
                  <div className="glass-panel p-5 rounded-2xl flex flex-col gap-3">
                    <h3 className="text-xs font-bold text-slate-400 font-mono tracking-widest uppercase">Energy Draw (kW/h)</h3>
                    <div className="h-64 relative mt-2">
                      {analytics && (
                        <Bar 
                          data={{
                            labels: analytics.labels,
                            datasets: [{
                              label: 'Total Power',
                              data: analytics.datasets.power,
                              backgroundColor: 'rgba(99, 102, 241, 0.45)',
                              borderColor: '#6366f1',
                              borderWidth: 1
                            }]
                          }}
                          options={chartOptions} 
                        />
                      )}
                    </div>
                  </div>

                  {/* Cooling Efficiency line */}
                  <div className="glass-panel p-5 rounded-2xl md:col-span-2 flex flex-col gap-3">
                    <h3 className="text-xs font-bold text-slate-400 font-mono tracking-widest uppercase">PUE Efficiency Performance (%)</h3>
                    <div className="h-64 relative mt-2">
                      {analytics && (
                        <Line 
                          data={{
                            labels: analytics.labels,
                            datasets: [{
                              label: 'PUE Score',
                              data: analytics.datasets.efficiency,
                              borderColor: '#10b981',
                              backgroundColor: 'rgba(16, 185, 129, 0.05)',
                              fill: true,
                              tension: 0.3
                            }]
                          }}
                          options={chartOptions} 
                        />
                      )}
                    </div>
                  </div>

                </div>
              ) : (
                <div className="glass-panel p-20 rounded-2xl flex items-center justify-center text-slate-500">
                  <RefreshCw className="h-8 w-8 text-slate-700 stroke-[1.5] animate-spin" />
                </div>
              )}

            </div>
          )}

          {/* TAB 5: CONTROL CENTER / FAULT INJECTOR */}
          {activeTab === 'control' && (
            <div className="glass-panel p-6 rounded-2xl flex flex-col gap-6">
              
              <div className="border-b border-white/5 pb-4">
                <h2 className="text-lg font-bold text-slate-200 font-mono tracking-wider">Fault Injection Desk</h2>
                <p className="text-xs text-slate-500 font-mono">Manually trigger device failures to inspect Fog intelligence & alert processing rules.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                
                {/* Fault list explanations */}
                <div className="glass-panel p-5 rounded-2xl flex flex-col gap-3 border-amber-500/10">
                  <h3 className="text-xs font-bold text-amber-400 font-mono tracking-widest uppercase flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4" />
                    Failure Behaviors
                  </h3>
                  
                  <div className="flex flex-col gap-3 text-xs text-slate-400 mt-2 font-sans">
                    <div>
                      <strong className="text-slate-200">1. CPU Load Saturation</strong>
                      <p className="text-[11px] text-slate-500 mt-0.5">Spikes CPU of the rack to 98%+. Deducts health score, increases fan RPM to max, and generates WARNING alert.</p>
                    </div>
                    <div>
                      <strong className="text-slate-200">2. Fan Cooling Failure</strong>
                      <p className="text-[11px] text-slate-500 mt-0.5">Shuts down the rack cooling fan (0 RPM). Temperature climbs rapidly, health drops, and triggers a CRITICAL alert and an INCIDENT.</p>
                    </div>
                    <div>
                      <strong className="text-slate-200">3. Temperature Overheating</strong>
                      <p className="text-[11px] text-slate-500 mt-0.5">Blocks rack air register, spiking temperature to 42°C+. Triggers an EMERGENCY alarm and opens an Incident Console record.</p>
                    </div>
                  </div>
                </div>

                {/* Injector panel */}
                <div className="glass-panel p-5 rounded-2xl col-span-2 flex flex-col gap-4">
                  <h3 className="text-xs font-bold text-slate-300 font-mono tracking-widest uppercase">Target & Trigger Console</h3>

                  <div className="flex flex-col gap-4 mt-2">
                    {(userRole === 'operator' || userRole === 'manager') && (
                      <div className="bg-amber-950/20 border border-amber-500/20 p-4 rounded-xl flex items-start gap-3 mt-1">
                        <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
                        <div>
                          <h4 className="text-xs font-bold text-amber-400 font-mono uppercase">Access Restricted</h4>
                          <p className="text-xs text-slate-400 mt-1">Your active role ({userRole.toUpperCase()}) does not have permission to trigger server room events. Select Administrator or Maintenance Engineer in the header to modify simulation states.</p>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="text-[10px] text-slate-500 font-mono uppercase font-bold">1. Select Server Rack</label>
                      <select 
                        id="fault-rack-select"
                        disabled={userRole === 'operator' || userRole === 'manager'}
                        className="w-full p-2.5 mt-1 text-xs bg-slate-900 border border-white/10 rounded-lg text-slate-200 focus:outline-none focus:border-cyan-500 font-mono disabled:opacity-30 disabled:pointer-events-none"
                        onChange={(e) => setSelectedRackId(e.target.value)}
                        value={selectedRackId || ''}
                      >
                        <option value="">-- Choose Rack ID --</option>
                        {Object.keys(racks).sort().map(id => (
                          <option key={id} value={id}>{id.toUpperCase()} ({racks[id].status})</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] text-slate-500 font-mono uppercase font-bold">2. Inject Simulation Event</label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                        <button
                          disabled={!selectedRackId || userRole !== 'admin'}
                          onClick={() => handleInjectFault(selectedRackId!, 'cpu_spike')}
                          className="bg-orange-950/30 hover:bg-orange-900 border border-orange-500/20 px-3 py-2 rounded-lg text-xs font-mono font-bold text-orange-400 disabled:opacity-30 disabled:pointer-events-none transition-all"
                        >
                          CPU Spike
                        </button>
                        <button
                          disabled={!selectedRackId || userRole !== 'admin'}
                          onClick={() => handleInjectFault(selectedRackId!, 'fan_failure')}
                          className="bg-red-950/30 hover:bg-red-900 border border-red-500/20 px-3 py-2 rounded-lg text-xs font-mono font-bold text-red-400 disabled:opacity-30 disabled:pointer-events-none transition-all"
                        >
                          Fan Failure
                        </button>
                        <button
                          disabled={!selectedRackId || userRole !== 'admin'}
                          onClick={() => handleInjectFault(selectedRackId!, 'temp_spike')}
                          className="bg-rose-950/30 hover:bg-rose-900 border border-rose-500/20 px-3 py-2 rounded-lg text-xs font-mono font-bold text-rose-400 disabled:opacity-30 disabled:pointer-events-none transition-all"
                        >
                          HVAC Blockage
                        </button>
                        <button
                          disabled={!selectedRackId || (userRole !== 'admin' && userRole !== 'engineer')}
                          onClick={() => handleInjectFault(selectedRackId!, 'recover')}
                          className="bg-emerald-950/30 hover:bg-emerald-900 border border-emerald-500/20 px-3 py-2 rounded-lg text-xs font-mono font-bold text-emerald-400 disabled:opacity-30 disabled:pointer-events-none transition-all"
                        >
                          Reset / Recover
                        </button>
                      </div>
                    </div>

                    {selectedRackId && (
                      <div className="border-t border-white/5 pt-4 mt-2">
                        <h4 className="text-xs font-mono font-bold text-slate-300">Selected Rack State:</h4>
                        <div className="flex gap-4 text-xs font-mono text-slate-400 mt-2">
                          <span>Health: <strong className="text-slate-200">{racks[selectedRackId]?.healthScore}%</strong></span>
                          <span>Temp: <strong className="text-slate-200">{racks[selectedRackId]?.metrics.temperature}°C</strong></span>
                          <span>CPU: <strong className="text-slate-200">{racks[selectedRackId]?.metrics.cpu}%</strong></span>
                          <span>Status: <strong className="text-slate-200">{racks[selectedRackId]?.status}</strong></span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

              </div>

            </div>
          )}

        </main>
      </div>

      {/* Footer bar */}
      <footer className="glass-panel border-t border-white/5 py-3 px-6 text-center text-[10px] text-slate-500 font-mono flex justify-between">
        <span>EdgeCool AI • Fog Computing Node 12 • Location: Zone-B</span>
        <span>AWS SQS Learner Lab Pipeline System</span>
      </footer>

    </div>
  );
}
