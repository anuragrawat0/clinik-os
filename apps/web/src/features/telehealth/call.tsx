'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { clinicalTime } from '@/features/emr/emr-data';
import { LoadError, ReadError } from '@/features/m1/ui';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { cn } from '@/lib/utils';
import {
  sendMessage,
  videoMessages,
  videoToken,
  type Message,
  type VideoTarget,
  type Visit,
} from './video-data';

const mediaPermissions = 'camera; microphone; autoplay; fullscreen';
const timeLabel = (instant: string, zone: string) =>
  new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: zone,
  }).format(new Date(instant));

function countdown(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? 'day' : 'days'} ${hours % 24} h`;
  }
  if (hours > 0) return `${hours} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function Waiting({ visit }: { visit: Visit }) {
  const initialSeconds = Math.max(
    0,
    Math.ceil((Date.parse(visit.opensAt) - Date.parse(visit.serverNow)) / 1000),
  );
  const [seconds, setSeconds] = useState(initialSeconds);
  useEffect(() => {
    const origin = performance.now();
    const timer = window.setInterval(
      () =>
        setSeconds(Math.max(0, initialSeconds - Math.floor((performance.now() - origin) / 1000))),
      250,
    );
    return () => window.clearInterval(timer);
  }, [initialSeconds]);
  return (
    <>
      <p role="status">Waiting for the video visit</p>
      <p className="text-sm text-muted-foreground">
        Opens at {clinicalTime(visit.opensAt, visit.timezone)} · {visit.timezone}
      </p>
      <p>
        Opens in <time>{countdown(seconds)}</time>
      </p>
    </>
  );
}

function DeviceCheck() {
  const run = useSingleFlightSubmit();
  const check = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Media devices unavailable');
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      for (const track of stream.getTracks()) track.stop();
    },
  });
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        type="button"
        tone="quiet"
        disabled={check.isPending}
        onClick={() => void run(() => check.mutateAsync())}
      >
        Check camera and microphone
      </Button>
      {check.isSuccess && <p role="status">Camera and microphone are ready.</p>}
      {check.isError && (
        <p role="alert">
          Camera or microphone access failed. Check your browser permissions and try again.
        </p>
      )}
    </div>
  );
}

function JoinVideo({ target, videoMode }: { target: VideoTarget; videoMode: Visit['videoMode'] }) {
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const join = useMutation({ gcTime: 0, mutationFn: () => videoToken(target) });
  if (join.data) {
    return videoMode === 'daily' && join.data.roomUrl ? (
      <iframe
        className="aspect-video min-h-64 w-full rounded-lg border-0 bg-muted"
        title="Video call"
        src={join.data.roomUrl}
        allow={mediaPermissions}
        allowFullScreen
        referrerPolicy="no-referrer"
      />
    ) : (
      <p
        role="status"
        className="grid min-h-64 w-full place-items-center rounded-lg bg-panel p-4 text-center text-muted-foreground"
      >
        Video unavailable (test mode)
      </p>
    );
  }
  return (
    <>
      <Button
        disabled={!hydrated || join.isPending}
        type="button"
        onClick={() => void run(() => join.mutateAsync())}
      >
        Join video
      </Button>
      {join.isError && <LoadError error={join.error} />}
    </>
  );
}

export function CallPanel({
  visit,
  patient,
  closeConfirmed = true,
  endedMessage = 'The call has ended.',
  action,
  notice,
  className,
}: {
  visit: Visit;
  patient: boolean;
  closeConfirmed?: boolean;
  endedMessage?: string;
  /** Sits beside the title. The row keeps its height, so the video does not move with it. */
  action?: ReactNode;
  /**
   * Sits below the video, or on a wide screen between the title and the action, where the sticky
   * card always shows it. That row does not grow: a long message covers the top of the video.
   */
  notice?: ReactNode;
  className?: string;
}) {
  const active = visit.state === 'ready' || visit.state === 'live';
  return (
    <Card
      className={cn(
        'grid justify-items-start gap-3',
        !patient && 'lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-rows-[2.75rem_auto]',
        className,
      )}
      aria-label="Video call"
    >
      <div
        className={cn(
          'flex w-full items-center justify-between gap-3',
          !patient && 'min-h-11 lg:contents',
        )}
      >
        <CardTitle className={cn(!patient && 'lg:row-start-1 lg:self-center')}>
          Video call
        </CardTitle>
        {action && <div className="lg:col-start-3 lg:row-start-1">{action}</div>}
      </div>
      <div
        className={cn(
          'grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-3',
          !patient && 'lg:col-span-3 lg:row-start-2',
        )}
      >
        {visit.state === 'waiting' && <Waiting visit={visit} />}
        {visit.state === 'ended' && (
          <p role="status">{closeConfirmed ? endedMessage : 'New joins are closed.'}</p>
        )}
        {visit.state === 'expired' && <p role="status">The video visit window has expired.</p>}
        {visit.state === 'unavailable' && <p role="status">This video visit is unavailable.</p>}
        {patient && (active || visit.state === 'waiting') && <DeviceCheck />}
        {active && (
          <JoinVideo
            key={visit.videoMode}
            videoMode={visit.videoMode}
            target={{ orgId: visit.organizationId, id: visit.id, patient }}
          />
        )}
      </div>
      {notice && (
        <div className="w-full lg:relative lg:z-10 lg:col-start-2 lg:row-start-1 lg:h-11 lg:[&>*]:my-0 lg:[&>*]:flex lg:[&>*]:min-h-11 lg:[&>*]:items-center lg:[&>*]:px-3 lg:[&>*]:py-0.5">
          {notice}
        </div>
      )}
    </Card>
  );
}

interface ChatData {
  messages: Message[];
  cursor: string | null;
}

export function Chat({ visit, patient }: { visit: Visit; patient: boolean }) {
  const cache = useQueryClient();
  const [body, setBody] = useState('');
  const [validation, setValidation] = useState(false);
  const hydrated = useHydrated();
  const run = useSingleFlightSubmit();
  const target = { orgId: visit.organizationId, id: visit.id, patient };
  const key = ['video-chat', target.orgId, target.id, patient];
  const list = useQuery({
    queryKey: key,
    gcTime: 0,
    retry: false,
    refetchInterval: visit.canChat ? 3000 : false,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }): Promise<ChatData> => {
      const previous = cache.getQueryData<ChatData>(key);
      const messages = [...(previous?.messages ?? [])];
      let cursor = previous?.cursor ?? null;
      let hasMore: boolean;
      do {
        const page = await videoMessages(target, cursor, signal);
        messages.push(...page.items);
        cursor = page.nextCursor ?? cursor;
        hasMore = page.hasMore && page.nextCursor !== null;
      } while (hasMore);
      return { messages, cursor };
    },
  });
  const { refetch } = list;
  const send = useMutation({
    gcTime: 0,
    mutationFn: (text: string) => sendMessage(target, text),
    onSuccess: () => {
      setBody('');
      void refetch();
    },
  });
  useEffect(() => {
    if (!visit.canChat) void refetch();
  }, [visit.canChat, refetch]);

  return (
    <Card className="grid gap-3" aria-label="Consultation chat">
      <CardTitle>Consultation chat</CardTitle>
      {list.isPending && <LoadingSkeleton label="Loading chat" rows={2} />}
      {list.isError && <ReadError error={list.error} />}
      {list.data?.messages.length === 0 && (
        <p className="text-muted-foreground">No messages yet.</p>
      )}
      {!!list.data?.messages.length && (
        <ol className="grid max-h-80 gap-2 overflow-y-auto" aria-label="Messages" role="log">
          {list.data.messages.map((message) => (
            <li
              key={message.id}
              className={cn(
                'w-fit max-w-[88%] min-w-0 rounded-lg px-3.5 py-2.5',
                message.mine ? 'justify-self-end bg-secondary' : 'bg-panel',
              )}
            >
              <p className="text-xs text-muted-foreground">
                {message.mine ? 'You' : patient ? 'Doctor' : 'Patient'} ·{' '}
                {timeLabel(message.createdAt, visit.timezone)}
              </p>
              <p className="text-sm whitespace-pre-wrap wrap-anywhere">{message.body}</p>
            </li>
          ))}
        </ol>
      )}
      {visit.canChat ? (
        <form
          method="post"
          autoComplete="off"
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = body.trim();
            if (!value || [...value].length > 2000) {
              setValidation(true);
              return;
            }
            if (hydrated) void run(() => send.mutateAsync(value));
          }}
        >
          <label htmlFor="chat-message" className="text-sm font-semibold">
            Message
          </label>
          <Textarea
            id="chat-message"
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              setValidation(false);
            }}
            disabled={send.isPending}
            spellCheck={false}
          />
          {validation && <p role="alert">Enter a message of 1 to 2,000 characters.</p>}
          {send.isError && <LoadError error={send.error} />}
          <Button
            className="justify-self-start"
            type="submit"
            disabled={!hydrated || send.isPending}
          >
            Send message
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">Chat is read-only.</p>
      )}
    </Card>
  );
}
