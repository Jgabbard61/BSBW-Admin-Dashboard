'use client'

import { useEffect, useRef, useState } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { Bot, Send, Loader2, User, RotateCcw } from 'lucide-react'

interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
}

const STORAGE_KEY = 'ops_agent_conversation_id'

const QUICK_ACTIONS: Array<{ label: string; message: string }> = [
  { label: 'Onboard a buyer', message: 'I want to onboard a new buyer.' },
  { label: 'Attach vendor to campaign', message: 'I want to attach an existing vendor to a campaign.' },
  { label: 'Change a payout', message: "I want to change a vendor's payout percentage on a campaign." },
  { label: 'Pause / resume a vendor', message: 'I want to pause or resume a vendor.' },
  { label: 'Audit a buyer\'s RTBs', message: "Audit a buyer's RTB/target setup for errors." },
  { label: 'Look something up', message: 'I have a question about an existing vendor, buyer, or campaign.' },
]

export function OpsAgentContent() {
  const { toast } = useToast()
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  async function init() {
    setLoadingHistory(true)
    try {
      let id: string | null = null
      try {
        id = window.localStorage.getItem(STORAGE_KEY)
      } catch {
        // private browsing / blocked storage — just start a fresh conversation
      }

      if (id) {
        const res = await fetch(`/api/ops-agent/conversations/${id}`)
        if (res.ok) {
          const data = await res.json()
          setConversationId(data.id)
          setMessages(data.messages || [])
          setLoadingHistory(false)
          return
        }
      }

      await startNewConversation()
    } finally {
      setLoadingHistory(false)
    }
  }

  async function startNewConversation() {
    const res = await fetch('/api/ops-agent/conversations', { method: 'POST' })
    if (!res.ok) {
      toast({ title: 'Could not start a new conversation', variant: 'destructive' })
      return
    }
    const data = await res.json()
    setConversationId(data.id)
    setMessages([])
    try {
      window.localStorage.setItem(STORAGE_KEY, data.id)
    } catch {
      // ignore — per-viewer convenience only
    }
  }

  async function send(override?: string) {
    const text = (override ?? input).trim()
    if (!text || !conversationId || sending) return

    setInput('')
    setSending(true)
    // Optimistic: show the user's message immediately
    setMessages((prev) => [
      ...prev,
      { id: `local_${Date.now()}`, role: 'user', content: text, created_at: new Date().toISOString() },
    ])

    try {
      const res = await fetch(`/api/ops-agent/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast({ title: 'The agent had trouble with that', description: data?.error, variant: 'destructive' })
        return
      }
      setMessages((prev) => [
        ...prev,
        { id: `reply_${Date.now()}`, role: 'assistant', content: data.reply || '', created_at: new Date().toISOString() },
      ])
    } catch {
      toast({ title: 'Could not reach the agent', variant: 'destructive' })
    } finally {
      setSending(false)
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)]">
      <PageHeader
        title="Ops Assistant"
        description="Paste a buyer spec to onboard it, ask to change a vendor's payout, or ask it to look something up. It'll ask follow-up questions if anything's missing, and always confirms before changing anything."
        actions={
          <Button variant="outline" size="sm" onClick={() => void startNewConversation()}>
            <RotateCcw className="h-4 w-4 mr-2" />
            New conversation
          </Button>
        }
      />

      <Card className="flex-1 mt-4 flex flex-col overflow-hidden">
        <CardContent className="flex-1 flex flex-col p-0 overflow-hidden">
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-4">
            {loadingHistory ? (
              <div className="flex items-center justify-center h-full text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center text-muted-foreground gap-4">
                <Bot className="h-10 w-10 opacity-40" />
                <p className="max-w-sm text-sm">
                  Try pasting a buyer approval spec, type naturally like you&apos;re talking to a person, or pick something below
                  to get started.
                </p>
                <div className="flex flex-wrap gap-2 justify-center max-w-md">
                  {QUICK_ACTIONS.map((qa) => (
                    <Button
                      key={qa.label}
                      variant="outline"
                      size="sm"
                      disabled={!conversationId || sending}
                      onClick={() => void send(qa.message)}
                    >
                      {qa.label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={cn('flex gap-3', m.role === 'user' && 'flex-row-reverse')}>
                  <div
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                      m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                    )}
                  >
                    {m.role === 'user' ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                  </div>
                  <div
                    className={cn(
                      'max-w-[75%] rounded-lg px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed',
                      m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                    )}
                  >
                    {m.content}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <div className="flex gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="rounded-lg px-4 py-2.5 bg-muted text-muted-foreground text-sm flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking...
                </div>
              </div>
            )}
          </div>

          {messages.length > 0 && (
            <div className="border-t px-4 pt-2 flex flex-wrap gap-1.5">
              {QUICK_ACTIONS.map((qa) => (
                <Button
                  key={qa.label}
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-muted-foreground"
                  disabled={!conversationId || sending}
                  onClick={() => void send(qa.message)}
                >
                  {qa.label}
                </Button>
              ))}
            </div>
          )}
          <div className="border-t p-4 flex gap-2 items-end">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type a message... (Enter to send, Shift+Enter for a new line)"
              className="min-h-[44px] max-h-32 resize-none"
              disabled={!conversationId || sending}
            />
            <Button onClick={() => void send()} disabled={!input.trim() || !conversationId || sending} size="icon">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
