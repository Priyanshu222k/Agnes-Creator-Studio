import { useCallback, useEffect, useRef, useState } from 'react';
import { AgnesApiError, pollVideoJobStatus } from '../lib/api';
import { loadVideoJobs, saveVideoJobs } from '../lib/storage';
import type {
  AgnesRegion,
  GeneratedVideo,
  ToastItem,
  VideoJob,
  VideoJobRequestSnapshot,
} from '../types/agnes';

const BASE_POLL_MS = 4_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_POLL_DURATION_MS = 15 * 60 * 1_000;

interface UseVideoJobsOptions {
  apiKey: string;
  region: AgnesRegion;
  onVideoCompleted: (video: GeneratedVideo) => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

export function useVideoJobs({
  apiKey,
  region,
  onVideoCompleted,
  onToast,
}: UseVideoJobsOptions) {
  const [jobs, setJobs] = useState<VideoJob[]>(() => loadVideoJobs());
  const inFlightRef = useRef<Set<string>>(new Set());
  const jobsRef = useRef<VideoJob[]>(jobs);

  useEffect(() => {
    jobsRef.current = jobs;
    saveVideoJobs(jobs);
  }, [jobs]);

  const addJob = useCallback((videoId: string, request: VideoJobRequestSnapshot, initialStatus: string) => {
    const now = Date.now();
    const newJob: VideoJob = {
      videoId,
      modelName: request.model,
      prompt: request.prompt,
      mode: request.mode,
      seconds: request.seconds,
      size: request.size,
      aspectRatio: request.aspect_ratio ?? 'auto',
      status: initialStatus.toLowerCase() === 'processing' ? 'processing' : 'queued',
      rawStatus: initialStatus || 'queued',
      progress: 0,
      createdAt: now,
      updatedAt: now,
      pollingStartedAt: now,
      nextPollAt: now + BASE_POLL_MS,
      retryDelayMs: BASE_POLL_MS,
      request,
    };
    setJobs((prev) => [newJob, ...prev.filter((j) => j.videoId !== videoId)]);
    return newJob;
  }, []);

  const addFailedJob = useCallback(
    (
      request: VideoJobRequestSnapshot,
      errorMessage: string,
      details?: { url?: string; contentType?: string; status?: number }
    ) => {
      const now = Date.now();
      const syntheticId = `preflight_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const failedJob: VideoJob = {
        videoId: syntheticId,
        modelName: request.model,
        prompt: request.prompt,
        mode: request.mode,
        seconds: request.seconds,
        size: request.size,
        aspectRatio: request.aspect_ratio ?? 'auto',
        status: 'failed',
        rawStatus: 'preflight_failed',
        progress: 0,
        errorMessage,
        failedUrl: details?.url,
        failedContentType: details?.contentType,
        failedStatus: details?.status,
        createdAt: now,
        updatedAt: now,
        pollingStartedAt: now,
        retryDelayMs: BASE_POLL_MS,
        request,
      };
      setJobs((prev) => [failedJob, ...prev]);
      return failedJob;
    },
    []
  );

  const pauseJob = useCallback((videoId: string) => {
    setJobs((prev) =>
      prev.map((job) =>
        job.videoId === videoId
          ? { ...job, status: 'paused', updatedAt: Date.now(), nextPollAt: undefined }
          : job
      )
    );
  }, []);

  const resumeJob = useCallback((videoId: string) => {
    const now = Date.now();
    setJobs((prev) =>
      prev.map((job) =>
        job.videoId === videoId
          ? {
              ...job,
              status: 'processing',
              errorMessage: undefined,
              pollingStartedAt: now,
              updatedAt: now,
              nextPollAt: now,
              retryDelayMs: BASE_POLL_MS,
            }
          : job
      )
    );
  }, []);

  const removeJob = useCallback((videoId: string) => {
    inFlightRef.current.delete(videoId);
    setJobs((prev) => prev.filter((job) => job.videoId !== videoId));
  }, []);

  const clearFinishedJobs = useCallback(() => {
    setJobs((prev) =>
      prev.filter((job) => job.status === 'queued' || job.status === 'processing')
    );
  }, []);

  const pollOne = useCallback(
    async (job: VideoJob) => {
      if (!apiKey.trim()) return;
      if (inFlightRef.current.has(job.videoId)) return;

      const now = Date.now();
      if (now - job.pollingStartedAt >= MAX_POLL_DURATION_MS) {
        setJobs((prev) =>
          prev.map((item) =>
            item.videoId === job.videoId
              ? {
                  ...item,
                  status: 'timed_out',
                  updatedAt: now,
                  nextPollAt: undefined,
                  errorMessage:
                    'Stopped polling after 15 minutes. Free-tier shared queues can be slow — click Resume Polling to check again.',
                }
              : item
          )
        );
        return;
      }

      inFlightRef.current.add(job.videoId);
      try {
        const result = await pollVideoJobStatus(apiKey, region, job.videoId, job.modelName);
        const ts = Date.now();

        if (result.error) {
          const msg = result.error.message || 'Video generation failed.';
          setJobs((prev) =>
            prev.map((item) =>
              item.videoId === job.videoId
                ? {
                    ...item,
                    status: 'failed',
                    rawStatus: result.status || 'failed',
                    errorMessage: msg,
                    updatedAt: ts,
                    nextPollAt: undefined,
                  }
                : item
            )
          );
          onToast({ tone: 'error', title: 'Video generation failed', description: msg });
          return;
        }

        const statusLower = result.status.toLowerCase();

        if (statusLower === 'failed' || statusLower === 'error' || statusLower === 'cancelled' || statusLower === 'canceled') {
          const msg = `Agnes AI marked this video job as "${result.status}".`;
          setJobs((prev) =>
            prev.map((item) =>
              item.videoId === job.videoId
                ? {
                    ...item,
                    status: 'failed',
                    rawStatus: result.status,
                    errorMessage: msg,
                    updatedAt: ts,
                    nextPollAt: undefined,
                  }
                : item
            )
          );
          onToast({ tone: 'error', title: 'Video job failed', description: msg });
          return;
        }

        if (statusLower === 'completed') {
          if (!result.url) {
            const msg = 'Job completed without a playable video URL in the response.';
            setJobs((prev) =>
              prev.map((item) =>
                item.videoId === job.videoId
                  ? {
                      ...item,
                      status: 'failed',
                      rawStatus: 'completed',
                      progress: 100,
                      errorMessage: msg,
                      updatedAt: ts,
                      nextPollAt: undefined,
                    }
                  : item
              )
            );
            onToast({ tone: 'error', title: 'Missing video URL', description: msg });
            return;
          }

          setJobs((prev) =>
            prev.map((item) =>
              item.videoId === job.videoId
                ? {
                    ...item,
                    status: 'completed',
                    rawStatus: 'completed',
                    progress: 100,
                    url: result.url,
                    errorMessage: undefined,
                    updatedAt: ts,
                    nextPollAt: undefined,
                  }
                : item
            )
          );

          onVideoCompleted({
            id: `vid_${job.videoId}_${ts}`,
            kind: 'video',
            videoId: job.videoId,
            url: result.url,
            prompt: job.prompt,
            model: job.modelName,
            mode: job.mode,
            seconds: job.seconds,
            size: job.size,
            aspectRatio: job.aspectRatio,
            createdAt: ts,
          });

          onToast({
            tone: 'success',
            title: 'Video ready',
            description: `${job.seconds}s · ${job.size} (${job.aspectRatio}) finished rendering.`,
          });
          return;
        }

        setJobs((prev) =>
          prev.map((item) =>
            item.videoId === job.videoId
              ? {
                  ...item,
                  status: statusLower === 'queued' || statusLower === 'pending' ? 'queued' : 'processing',
                  rawStatus: result.status || 'processing',
                  progress: result.progress,
                  errorMessage: undefined,
                  updatedAt: ts,
                  retryDelayMs: BASE_POLL_MS,
                  nextPollAt: ts + BASE_POLL_MS,
                }
              : item
          )
        );
      } catch (err) {
        const ts = Date.now();
        if (err instanceof AgnesApiError && err.status === 401) {
          setJobs((prev) =>
            prev.map((item) =>
              item.videoId === job.videoId
                ? {
                    ...item,
                    status: 'paused',
                    updatedAt: ts,
                    nextPollAt: undefined,
                    errorMessage: 'API key was rejected (HTTP 401). Update your key and resume polling.',
                  }
                : item
            )
          );
          return;
        }

        if (err instanceof AgnesApiError && err.status === 429) {
          const retryMs = err.retryAfterSeconds
            ? Math.min(MAX_BACKOFF_MS, err.retryAfterSeconds * 1000)
            : Math.min(MAX_BACKOFF_MS, Math.max(BASE_POLL_MS * 2, job.retryDelayMs * 2));
          setJobs((prev) =>
            prev.map((item) =>
              item.videoId === job.videoId
                ? {
                    ...item,
                    updatedAt: ts,
                    retryDelayMs: retryMs,
                    nextPollAt: ts + retryMs,
                    errorMessage: `Rate limited (429). Retrying automatically in ${Math.round(retryMs / 1000)}s.`,
                  }
                : item
            )
          );
          return;
        }

        const retryMs = Math.min(MAX_BACKOFF_MS, Math.max(BASE_POLL_MS * 2, job.retryDelayMs * 1.5));
        setJobs((prev) =>
          prev.map((item) =>
            item.videoId === job.videoId
              ? {
                  ...item,
                  updatedAt: ts,
                  retryDelayMs: retryMs,
                  nextPollAt: ts + retryMs,
                  errorMessage: `Temporary connection hiccup. Retrying in ${Math.round(retryMs / 1000)}s.`,
                }
              : item
          )
        );
      } finally {
        inFlightRef.current.delete(job.videoId);
      }
    },
    [apiKey, region, onVideoCompleted, onToast]
  );

  useEffect(() => {
    if (!apiKey.trim()) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      const due = jobsRef.current.filter(
        (job) =>
          (job.status === 'queued' || job.status === 'processing') &&
          (job.nextPollAt ?? 0) <= now &&
          !inFlightRef.current.has(job.videoId)
      );
      for (const job of due) {
        void pollOne(job);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [apiKey, pollOne]);

  const activeJobCount = jobs.filter(
    (job) => job.status === 'queued' || job.status === 'processing'
  ).length;

  return {
    jobs,
    activeJobCount,
    addJob,
    addFailedJob,
    pauseJob,
    resumeJob,
    removeJob,
    clearFinishedJobs,
  };
}
