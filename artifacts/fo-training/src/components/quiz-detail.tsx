import { useState } from 'react';
import { Link } from 'wouter';
import { FileQuestion } from 'lucide-react';
import { useGetQuizStatus, getGetQuizStatusQueryKey, useGetQuiz, getGetQuizQueryKey } from '@workspace/api-client-react';
import { useSession } from '@/lib/session';
import { EmptyState, ErrorState, PageTitle, SkeletonBlock } from './bits';
import { QuizRunner } from './quiz-runner';

export function QuizUnavailable() {
  return <EmptyState icon={FileQuestion} title="Quiz unavailable" body="This link is invalid or the quiz isn't available to your account." />;
}

export function QuizDetail({ id, supervisor }: { id: number; supervisor: boolean }) {
  const { user, userId } = useSession();
  const isSupervisor = user?.role === 'supervisor';
  const back = isSupervisor ? '/staff/supervisor' : user?.role === 'fo' ? '/fo/quizzes' : '/staff';
  return <div>
    <Link href={back} className="mb-3 inline-flex min-h-11 items-center font-bold hover:underline">&larr; {isSupervisor ? 'Supervisor corner' : user?.role === 'fo' ? 'All quizzes' : 'Staff home'}</Link>
    {user?.role === (supervisor ? 'supervisor' : 'fo')
      ? <AssignedQuiz key={`${userId}:${id}`} id={id} userId={userId} supervisor={supervisor} />
      : <QuizUnavailable />}
  </div>;
}

function AssignedQuiz({ id, userId, supervisor }: { id: number; userId: number; supervisor: boolean }) {
  const status = useGetQuizStatus(id, { query: {
    queryKey: [...getGetQuizStatusQueryKey(id), 'reader', userId, supervisor], gcTime: 0, retry: false,
  } });
  const item = status.data;
  const assigned = item?.id === id && item.kind === 'standalone' && item.supervisors === supervisor;
  const closed = assigned && (item.passed || (item.attemptCount > 0 && !item.allowRetake));
  // Keep the runner's detailed result visible during the post-submit refresh.
  const [submitted, setSubmitted] = useState(false);
  const quiz = useGetQuiz(id, { query: {
    enabled: assigned && !closed && !status.isError,
    queryKey: [...getGetQuizQueryKey(id), 'reader', userId, supervisor], gcTime: 0, retry: false,
  } });
  const failed = status.isError ? status : quiz.isError ? quiz : null;
  if (failed) return [403, 404].includes((failed.error as {status?: number})?.status ?? 0)
    ? <QuizUnavailable /> : <ErrorState error={failed.error} onRetry={() => failed.refetch()} />;
  if (status.isLoading || quiz.isLoading) return <SkeletonBlock className="h-80" />;
  if (!assigned) return <QuizUnavailable />;
  const detail = quiz.data;
  if (!closed && (!detail || detail.id !== id || detail.kind !== 'standalone' || !!detail.audience?.supervisors !== supervisor)) return <QuizUnavailable />;
  return <>
    <PageTitle kicker={`Pass mark ${item.passMark}%`} title={item.title} sub={item.description ?? undefined} />
    {closed && !submitted ? <EmptyState icon={FileQuestion} title={item.passed ? 'Already passed' : 'Not passed · retakes are not allowed'}
      body={item.bestScore != null ? `Best score: ${Math.round(item.bestScore)}%` : undefined} />
      : detail && <QuizRunner quiz={detail} userId={userId} retrying={!!item.attemptCount && !item.passed} onResult={() => setSubmitted(true)} />}
  </>;
}
