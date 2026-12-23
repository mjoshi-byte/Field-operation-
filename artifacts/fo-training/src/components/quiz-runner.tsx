import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight, Award, Check, RotateCw, X } from "lucide-react";
import { useSubmitQuizAttempt, type Quiz, type QuizResult } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { useRefreshAll } from "@/lib/session";
import { cn } from "@/lib/utils";
import { Btn, Pill } from "./bits";
import { ContentLanguageToggle, langProps, useContentLanguage } from "./content-language";

const BITS = Array.from({ length: 42 }, (_, i) => i);

export function Confetti() {
  const colors = ["hsl(var(--accent))", "hsl(var(--primary))", "hsl(var(--ok))", "hsl(var(--destructive))", "hsl(var(--info))"];
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {BITS.map((i) => {
        const left = (i * 37) % 100;
        return (
          <motion.span
            key={i}
            className="absolute top-0 block"
            style={{ left: `${left}%`, width: 8 + (i % 3) * 4, height: 14 + (i % 4) * 3, background: colors[i % 5], borderRadius: i % 3 === 0 ? 999 : 2 }}
            initial={{ y: -40, rotate: 0, opacity: 1 }}
            animate={{ y: "105vh", rotate: 360 + i * 30, x: ((i % 7) - 3) * 30, opacity: [1, 1, 0] }}
            transition={{ duration: 2.2 + (i % 5) * 0.35, delay: (i % 10) * 0.06, ease: "easeIn" }}
          />
        );
      })}
    </div>
  );
}

export function QuizRunner({ quiz, userId, onResult, startLanguage }: { quiz: Quiz; userId: number; onResult?: (r: QuizResult) => void; startLanguage?: string }) {
  const available = quiz.versions?.map((v) => v.language) ?? [];
  const [activeLang, pickLang] = useContentLanguage(available, startLanguage);
  const questions = (activeLang !== "en" && quiz.versions?.find((v) => v.language === activeLang)?.questions) || quiz.questions;
  const [answers, setAnswers] = useState<number[]>(() => questions.map(() => -1));
  const [idx, setIdx] = useState(0);
  const [result, setResult] = useState<QuizResult | null>(null);
  const submit = useSubmitQuizAttempt();
  const { toast } = useToast();
  const refresh = useRefreshAll();
  const q = questions[idx];
  const answered = answers.filter((a) => a >= 0).length;
  const last = idx === questions.length - 1;

  // Switching language keeps answers only when the two versions have the same shape; scoring uses the version submitted.
  const switchLang = (code: string) => {
    const next = (code !== "en" && quiz.versions?.find((v) => v.language === code)?.questions) || quiz.questions;
    const same = next.length === questions.length && next.every((nq, i) => nq.options.length === questions[i].options.length);
    pickLang(code);
    if (!same) { setAnswers(next.map(() => -1)); setIdx(0); }
  };

  const send = () => {
    submit.mutate(
      { quizId: quiz.id, data: { userId, answers, language: activeLang } },
      {
        onSuccess: (r) => {
          setResult(r);
          onResult?.(r);
          refresh();
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
        onError: (e) => toast({ title: "Could not submit", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  if (result) return <div {...langProps(activeLang)}><QuizResultView result={result} canRetake={quiz.allowRetake} onRetake={() => { setResult(null); setIdx(0); setAnswers(questions.map(() => -1)); }} /></div>;

  return (
    <div className="mx-auto max-w-2xl">
      <ContentLanguageToggle available={available} value={activeLang} onChange={switchLang} className="mb-3" testId="toggle-quiz-language" />
      <div className="mb-4 flex items-center gap-3">
        <div className="flex flex-1 gap-1">
          {questions.map((_, i) => (
            <button
              key={i}
              onClick={() => setIdx(i)}
              data-testid={`button-q-${i}`}
              className={cn("h-3 flex-1 rounded-full border-2 border-foreground transition-colors", i === idx ? "bg-accent" : answers[i] >= 0 ? "bg-primary" : "bg-card")}
              aria-label={`Question ${i + 1}`}
            />
          ))}
        </div>
        <span className="font-mono text-sm font-bold">{idx + 1}/{questions.length}</span>
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={`${activeLang}-${idx}`} {...langProps(activeLang)} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }} transition={{ duration: 0.18 }} className="logcard p-5">
          <div className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Question {idx + 1}</div>
          <h2 className="mt-1 font-display text-2xl font-bold leading-snug" data-testid="text-question">{q.question}</h2>
          <div className="mt-5 space-y-3">
            {q.options.map((o, oi) => {
              const sel = answers[idx] === oi;
              return (
                <button
                  key={oi}
                  data-testid={`option-${idx}-${oi}`}
                  onClick={() => setAnswers((a) => a.map((v, i) => (i === idx ? oi : v)))}
                  className={cn(
                    "flex min-h-16 w-full items-center gap-4 rounded-xl border-2 px-4 py-3 text-left text-[17px] transition-all",
                    sel ? "border-foreground bg-accent font-bold shadow-[3px_3px_0_hsl(var(--foreground))]" : "border-foreground/40 bg-card hover:border-foreground",
                  )}
                >
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-foreground font-mono font-bold", sel ? "bg-foreground text-background" : "")}>
                    {String.fromCharCode(65 + oi)}
                  </span>
                  {o}
                </button>
              );
            })}
          </div>
        </motion.div>
      </AnimatePresence>
      <div className="mt-5 flex items-center justify-between gap-3">
        <Btn variant="outline" size="lg" disabled={idx === 0} onClick={() => setIdx(idx - 1)} testId="button-prev">
          <ArrowLeft className="h-5 w-5" /> Back
        </Btn>
        {last ? (
          <Btn variant="accent" size="lg" disabled={answered < questions.length || submit.isPending} onClick={send} testId="button-submit-quiz">
            {submit.isPending ? "Checking..." : `Submit (${answered}/${questions.length})`}
          </Btn>
        ) : (
          <Btn size="lg" onClick={() => setIdx(idx + 1)} testId="button-next">
            Next <ArrowRight className="h-5 w-5" />
          </Btn>
        )}
      </div>
    </div>
  );
}

export function QuizResultView({ result, canRetake, onRetake }: { result: QuizResult; canRetake: boolean; onRetake: () => void }) {
  const cert = result.certificate;
  return (
    <div className="mx-auto max-w-2xl space-y-5" data-testid="quiz-result">
      {result.passed && <Confetti />}
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 220, damping: 16 }}
        className={cn("relative overflow-hidden rounded-2xl border-2 border-foreground p-6 shadow-[6px_6px_0_hsl(var(--foreground))]", result.passed ? "bg-ok text-ok-foreground" : "bg-destructive text-destructive-foreground")}
      >
        <div className="font-mono text-xs font-bold uppercase tracking-[0.2em] opacity-80">Pass mark {result.passMark}%</div>
        <div className="mt-1 flex items-end gap-4">
          <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 }} className="font-display text-7xl font-extrabold tabular-nums" data-testid="text-score">
            {Math.round(result.score)}%
          </motion.div>
          <div className="pb-3 text-lg font-bold">{result.correctCount} of {result.total} correct</div>
        </div>
        <motion.div
          initial={{ scale: 2.4, rotate: -30, opacity: 0 }}
          animate={{ scale: 1, rotate: -10, opacity: 1 }}
          transition={{ delay: 0.35, type: "spring", stiffness: 300, damping: 14 }}
          className="absolute right-5 top-5 rounded-lg border-4 border-current px-3 py-1 font-display text-2xl font-extrabold uppercase"
          data-testid="text-pass-fail"
        >
          {result.passed ? "Passed" : "Not yet"}
        </motion.div>
      </motion.div>

      {result.userStatus === "retraining" && !result.passed && (
        <div className="hazard rounded-xl border-2 border-foreground p-1">
          <div className="rounded-lg bg-card p-4 font-bold">You have been marked for retraining. Your trainer will reach out to go over this material with you.</div>
        </div>
      )}

      {cert && (
        <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.6 }} className="logcard flex flex-col items-start gap-3 bg-accent p-5">
          <Award className="h-10 w-10" />
          <div className="font-display text-2xl font-extrabold">Your certificate is ready.</div>
          <p>Five days in the field, one final quiz — and you cleared both. Certificate no. <b className="font-mono">{cert.certificateNumber}</b>.</p>
          <Link href="/fo/certificate" className="inline-flex min-h-14 items-center gap-2 rounded-xl border-2 border-foreground bg-primary px-6 text-lg font-bold text-primary-foreground shadow-[3px_3px_0_hsl(var(--foreground))]" data-testid="link-certificate">
            View certificate <ArrowRight className="h-5 w-5" />
          </Link>
        </motion.div>
      )}

      {result.wrong.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-display text-xl font-bold">Review your answers</h3>
          {result.wrong.map((w) => (
            <div key={w.questionIndex} className="logcard p-4" data-testid={`wrong-${w.questionIndex}`}>
              <div className="font-mono text-xs font-bold uppercase text-muted-foreground">Question {w.questionIndex + 1}</div>
              <div className="mt-1 text-lg font-bold">{w.question}</div>
              <div className="mt-3 space-y-2">
                <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-destructive">
                  <X className="mt-0.5 h-5 w-5 shrink-0" /> <span>Your answer: {w.options[w.selectedIndex] ?? "No answer"}</span>
                </div>
                <div className="flex items-start gap-2 rounded-lg bg-ok/10 p-2 font-bold text-ok">
                  <Check className="mt-0.5 h-5 w-5 shrink-0" /> <span>Correct: {w.options[w.correctIndex]}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {result.wrong.length === 0 && <Pill className="bg-ok text-ok-foreground border-foreground">Every answer correct</Pill>}

      {!result.passed && canRetake && (
        <Btn size="lg" variant="accent" onClick={onRetake} testId="button-retake" className="w-full">
          <RotateCw className="h-5 w-5" /> Try again
        </Btn>
      )}
    </div>
  );
}
