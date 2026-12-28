import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPack } from "@/domain-packs";
import { replayStart } from "@/lib/workspace/memoryReplay";
import { loadFirstQuestion, loadWorkspaceState } from "@/lib/workspace/state";
import { pageTitle } from "@/lib/workspace/title";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";

interface WorkspacePageProps {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{ replay?: string | string[] }>;
}

export async function generateMetadata({ params }: WorkspacePageProps): Promise<Metadata> {
  const { workspaceId } = await params;
  return { title: pageTitle(await loadFirstQuestion(workspaceId)) };
}

export default async function WorkspacePage({ params, searchParams }: WorkspacePageProps) {
  const { workspaceId } = await params;
  const { replay } = await searchParams;
  const state = await loadWorkspaceState(workspaceId);
  if (!state) notFound();

  const pack = getPack(state.workspace.packId);

  return (
    <WorkspaceShell
      state={state}
      workLabel={pack.vocabulary.workLabel}
      startStep={replayStart(replay, state.memorySteps?.length ?? 0)}
    />
  );
}
