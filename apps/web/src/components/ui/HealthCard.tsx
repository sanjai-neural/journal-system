import React from 'react';
import {
  Activity,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Server,
  HardDrive,
  Cpu,
  Clock,
} from 'lucide-react';
import { useHealth } from '../../hooks/useHealth.js';

export const HealthCard: React.FC = () => {
  const { data, isLoading, isError, error, refetch, isFetching } = useHealth();

  if (isLoading) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm animate-pulse">
        <div className="flex items-center space-x-3 mb-4">
          <div className="w-8 h-8 bg-slate-200 rounded-full"></div>
          <div className="h-5 bg-slate-200 rounded w-48"></div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="h-20 bg-slate-100 rounded-lg"></div>
          <div className="h-20 bg-slate-100 rounded-lg"></div>
          <div className="h-20 bg-slate-100 rounded-lg"></div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-red-900 shadow-sm">
        <div className="flex items-start space-x-3">
          <AlertTriangle className="w-6 h-6 text-red-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <h3 className="text-base font-semibold text-red-900">Backend API Offline</h3>
            <p className="text-sm text-red-700 mt-1">
              Could not connect to the Express server at{' '}
              <code className="bg-red-100 px-1 py-0.5 rounded font-mono text-xs">
                /api/v1/health
              </code>
              .
            </p>
            <p className="text-xs text-red-600 mt-2 font-mono">
              Error: {error instanceof Error ? error.message : 'Unknown network failure'}
            </p>
            <div className="mt-4">
              <button
                onClick={() => refetch()}
                disabled={isFetching}
                className="inline-flex items-center px-3 py-1.5 border border-red-300 text-xs font-medium rounded-md text-red-800 bg-white hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isFetching ? 'animate-spin' : ''}`} />
                Retry Connection
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const health = data?.data;
  const isHealthy = health?.status === 'healthy';

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Card Header */}
      <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center space-x-3">
          <div
            className={`p-2 rounded-lg ${isHealthy ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}
          >
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-lg font-bold text-slate-900">Live API Health Telemetry</h2>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                  isHealthy ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                {health?.status.toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Verified endpoint:{' '}
              <span className="font-mono text-slate-700 font-medium">GET /api/v1/health</span>{' '}
              &bull; {data?.message}
            </p>
          </div>
        </div>

        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex items-center px-3 py-1.5 border border-slate-300 shadow-sm text-xs font-medium rounded-md text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 mr-1.5 text-slate-400 ${isFetching ? 'animate-spin' : ''}`}
          />
          {isFetching ? 'Refreshing...' : 'Refresh Telemetry'}
        </button>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-slate-100 p-px">
        {/* Metric: Latency */}
        <div className="bg-white p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Roundtrip Latency</span>
            <Activity className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {data?.latencyMs} <span className="text-xs font-normal text-slate-500">ms</span>
          </div>
          <div className="text-[11px] text-emerald-600 font-medium mt-1">Real-time HTTP Proxy</div>
        </div>

        {/* Metric: Uptime */}
        <div className="bg-white p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Server Uptime</span>
            <Clock className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {health?.uptimeSeconds} <span className="text-xs font-normal text-slate-500">sec</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Process active</div>
        </div>

        {/* Metric: Environment */}
        <div className="bg-white p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Environment</span>
            <Server className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-xl font-bold text-slate-900 capitalize">{health?.environment}</div>
          <div className="text-[11px] text-slate-500 mt-1">API v{health?.version}</div>
        </div>

        {/* Metric: Memory */}
        <div className="bg-white p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Memory Heap</span>
            <Cpu className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {health?.system?.memoryUsageMb ?? 0}{' '}
            <span className="text-xs font-normal text-slate-500">MB</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Node {health?.system?.nodeVersion}</div>
        </div>
      </div>

      {/* Services Sub-systems status */}
      <div className="p-4 bg-slate-50/50 flex flex-wrap gap-4 text-xs text-slate-600 border-t border-slate-100">
        <div className="flex items-center space-x-2">
          <HardDrive className="w-4 h-4 text-slate-400" />
          <span className="font-medium text-slate-700">Storage Volume:</span>
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            {health?.services.storage === 'available' ? 'Private Isolation Active' : 'Offline'}
          </span>
        </div>

        <div className="flex items-center space-x-2">
          <Server className="w-4 h-4 text-slate-400" />
          <span className="font-medium text-slate-700">Database Layer:</span>
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
            Prisma Scaffolded (Phase 2 Target)
          </span>
        </div>

        <div className="ml-auto text-[11px] text-slate-400">
          Last Synced: {health?.timestamp ? new Date(health.timestamp).toLocaleTimeString() : 'N/A'}
        </div>
      </div>
    </div>
  );
};
