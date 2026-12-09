import type { TargetGranularity } from '@convex/target';
import type { CommentReplyTo, ThreadComment } from '../../../-components/comment-thread';
import type { Id } from '../../../../../../../convex/native/_generated/dataModel';

import { useEffect, useState } from 'react';
import { convexQuery } from '@convex-dev/react-query';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, notFound, useNavigate, useParams } from '@tanstack/react-router';
import { useConvex, useMutation as useConvexMutation } from 'convex/react';
import {
	Bell,
	Calendar,
	Check,
	Info,
	MessageSquare,
	MessagesSquare,
	Pencil,
	Plus,
	Trash2,
	X,
} from 'lucide-react';

import { EMOTE_EMOJI } from '@/components/emote/types';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
	ResponsiveSideDrawer,
	ResponsiveSideDrawerBody,
	ResponsiveSideDrawerContent,
	ResponsiveSideDrawerHeader,
	ResponsiveSideDrawerTrigger,
} from '@/components/ui/responsive-side-drawer';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { StatusIcon } from '@/icons';
import { useAuthSession } from '@/lib/auth/auth-client';
import { localizeError } from '@/lib/errors';
import { formatTimestamp } from '@/lib/utils/format-timestamp';
import * as m from '@/paraglide/messages.js';

import { UpvoteButton } from '../../-components/upvote-button';
import {
	CommentEditorProvider,
	CommentForm,
	revealComment,
	TeamBadge,
	CommentCard as ThreadCommentCard,
} from '../../../-components/comment-thread';
import {
	DetailActionsMenu,
	PeopleStack,
	PropertyRow,
	PropertySelect,
	SidebarGroup,
	TeamOnlyBox,
} from '../../../-components/detail-properties';
import { api as nativeApi } from '../../../../../../../convex/native/_generated/api';
import { FeedbackEventItem } from './feedback-event-item';
import { FeedbackTargetDrawer, formatFeedbackTarget } from './feedback-target-drawer';
import { MoveToForumDialog } from './move-to-forum-dialog';
import { NativeGithubConnections } from './native-github-connections';

const ROUTE = '/@{$org}/$project/feedback/$slug/' as const;
const STATUS_OPTIONS = [
	{ label: m.feedback_status_open, value: 'open' },
	{ label: m.feedback_status_in_progress, value: 'in-progress' },
	{ label: m.feedback_status_paused, value: 'paused' },
	{ label: m.feedback_status_completed, value: 'completed' },
	{ label: m.feedback_status_closed, value: 'closed' },
] as const;
const PRIORITY_OPTIONS = [
	{ label: m.feedback_priority_none, value: 'none' },
	{ label: m.feedback_priority_low, value: 'low' },
	{ label: m.feedback_priority_medium, value: 'medium' },
	{ label: m.feedback_priority_high, value: 'high' },
	{ label: m.feedback_priority_urgent, value: 'urgent' },
] as const;

type Comment = {
	id: Id<'feedbackComments'>;
	creationTime: number;
	author: { id: string; name: string; username: string } | null;
	canDelete: boolean;
	canEdit: boolean;
	content: string;
	updatedTime?: number | null;
	emotes: Array<{ authorProfileIds: Array<string>; content: string; count: number }>;
	isTeamMember: boolean;
	replyFeedbackCommentId: Id<'feedbackComments'> | null;
	replyTo: { id: Id<'feedbackComments'>; author: Comment['author'] } | null;
};
type Timeline =
	| { type: 'comment'; creationTime: number; data: Comment }
	| {
			type: 'event';
			creationTime: number;
			data: {
				id: Id<'feedbackEvents'>;
				actor: Comment['author'];
				eventType: string;
				metadata: { oldValue?: string; newValue?: string } | null;
				topic: { slug: string; title: string } | null;
			};
	  };
type Detail = {
	author: Comment['author'];
	assignedProfile: Comment['author'];
	board: { id: Id<'feedbackBoards'>; name: string } | null;
	currentProfile: { id: string } | null;
	feedback: {
		createdAt: number;
		id: Id<'feedback'>;
		answerCommentId: Id<'feedbackComments'> | null;
		assignedProfileId: Id<'profiles'> | null;
		boardId: Id<'feedbackBoards'>;
		priority: (typeof PRIORITY_OPTIONS)[number]['value'];
		status: (typeof STATUS_OPTIONS)[number]['value'];
		tags: Array<string>;
		target: string | null;
		targetGranularity: TargetGranularity | null;
		title: string;
		upvotes: number;
	};
	firstComment: Comment | null;
	following: boolean;
	hasUpvoted: boolean;
	movedTo: { slug: string; title: string } | null;
	permissions: { canManageContent: boolean };
	related: Array<{ id: Id<'feedback'>; slug: string; status: string; title: string }>;
	timeline: Array<Timeline>;
	timelineCursor: string | null;
	watchers: Array<Comment['author']>;
};

function timelineKey(item: Timeline) {
	return `${item.type}:${item.data.id}`;
}

export function mergeNativeFeedbackTimeline(...groups: Array<Array<Timeline>>) {
	const items = new Map<string, Timeline>();
	for (const item of groups.flat()) items.set(timelineKey(item), item);
	return [...items.values()].sort(
		(left, right) =>
			left.creationTime - right.creationTime || timelineKey(left).localeCompare(timelineKey(right))
	);
}

export function NativeFeedbackDetailRoute() {
	const params = useParams({ from: ROUTE });
	const navigate = useNavigate();
	const convex = useConvex();
	const session = useAuthSession();
	const { data: projectData } = useSuspenseQuery(
		convexQuery(nativeApi.projects.getBySlugs, {
			organizationSlug: params.org,
			projectSlug: params.project,
		})
	);
	if (!projectData?.project) throw notFound();
	const { data: rawDetail } = useSuspenseQuery(
		convexQuery(nativeApi.feedback.getDetail, {
			projectId: projectData.project.id,
			slug: params.slug,
		})
	);
	const { data: boards } = useSuspenseQuery(
		convexQuery(nativeApi.feedbackBoards.list, { projectId: projectData.project.id })
	);
	const { data: assignable } = useSuspenseQuery(
		convexQuery(nativeApi.feedback.listAssignableProfiles, { projectId: projectData.project.id })
	);
	const { data: candidates } = useSuspenseQuery(
		convexQuery(nativeApi.feedback.searchForLinking, {
			projectId: projectData.project.id,
			search: '',
		})
	);
	if (!rawDetail) throw notFound();
	const detail = rawDetail as Detail;
	const feedback = detail.feedback;
	const canEdit =
		detail.permissions.canManageContent || detail.currentProfile?.id === detail.author?.id;

	const mutations = {
		addRelation: useConvexMutation(nativeApi.feedback.addRelation),
		createComment: useConvexMutation(nativeApi.feedbackComments.create),
		removeComment: useConvexMutation(nativeApi.feedbackComments.remove),
		removeFeedback: useConvexMutation(nativeApi.feedback.remove),
		removeRelation: useConvexMutation(nativeApi.feedback.removeRelation),
		setAnswer: useConvexMutation(nativeApi.feedback.setAnswerComment),
		toggleEmote: useConvexMutation(nativeApi.feedbackComments.toggleEmote),
		toggleFollow: useConvexMutation(nativeApi.feedback.toggleFollow),
		updateAssigned: useConvexMutation(nativeApi.feedback.updateAssigned),
		updateBoard: useConvexMutation(nativeApi.feedback.updateBoard),
		updateComment: useConvexMutation(nativeApi.feedbackComments.update),
		updatePriority: useConvexMutation(nativeApi.feedback.updatePriority),
		updateStatus: useConvexMutation(nativeApi.feedback.updateStatus),
		updateTags: useConvexMutation(nativeApi.feedback.updateTags),
		updateTarget: useConvexMutation(nativeApi.feedback.updateTarget),
		updateTitle: useConvexMutation(nativeApi.feedback.updateTitle),
	};
	const [replyTo, setReplyTo] = useState<CommentReplyTo | null>(null);
	// A comment to bring into view once older timeline pages bring it in.
	const [pendingJump, setPendingJump] = useState<string | null>(null);
	const [title, setTitle] = useState(feedback.title);
	const [editTitle, setEditTitle] = useState(false);
	const [targetDrawerOpen, setTargetDrawerOpen] = useState(false);
	const [extraTimeline, setExtraTimeline] = useState<Array<Timeline>>([]);
	const [cursor, setCursor] = useState<string | null>(detail.timelineCursor);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [metadataDrawerOpen, setMetadataDrawerOpen] = useState(false);
	const [moveOpen, setMoveOpen] = useState(false);
	// Already moved: the event in the timeline links to the topic.
	const canMoveToForum =
		detail.permissions.canManageContent &&
		projectData.project.forumEnabled &&
		projectData.project.visibility !== 'archived' &&
		!detail.movedTo;
	const timeline = mergeNativeFeedbackTimeline(extraTimeline, detail.timeline);
	const pendingLoaded =
		!!pendingJump &&
		timeline.some((item) => item.type === 'comment' && item.data.id === pendingJump);

	async function performMutation<T>(
		operation: () => Promise<T>,
		onSuccess?: (result: T) => void | Promise<void>,
		fallback = m.common_something_went_wrong()
	) {
		setError(null);
		setBusy(true);
		try {
			const result = await operation();
			await onSuccess?.(result);
			return result;
		} catch (mutationError) {
			setError(localizeError(mutationError, fallback));
			return undefined;
		} finally {
			setBusy(false);
		}
	}

	async function submitComment(content: string) {
		setError(null);
		setBusy(true);
		try {
			await mutations.createComment({
				feedbackId: feedback.id,
				content,
				...(replyTo ? { replyFeedbackCommentId: replyTo.id as Id<'feedbackComments'> } : {}),
			});
			setReplyTo(null);
		} catch (mutationError) {
			setError(localizeError(mutationError, m.feedback_comment_post_failed()));
			throw mutationError;
		} finally {
			setBusy(false);
		}
	}

	async function loadMore() {
		if (!cursor) return;
		setError(null);
		setBusy(true);
		try {
			const page = await convex.query(nativeApi.feedback.listTimelinePage, {
				feedbackId: feedback.id,
				paginationOpts: { cursor, numItems: 20 },
			});
			if (page) {
				setExtraTimeline((current) => mergeNativeFeedbackTimeline(page.page, current));
				setCursor(page.isDone ? null : page.continueCursor);
			}
		} catch (loadError) {
			setError(localizeError(loadError, m.feedback_load_more_failed()));
		} finally {
			setBusy(false);
		}
	}

	// Load older timeline pages until the target renders; its card reads the
	// `#comment-<id>` hash on mount, then scrolls to and highlights itself.
	// A failed page stops the search rather than retrying in a loop.
	useEffect(() => {
		if (!pendingJump) return;
		if (pendingLoaded || !cursor || error) setPendingJump(null);
		else if (!busy) void loadMore();
		// loadMore is recreated every render; the state it reads is listed.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [busy, cursor, error, pendingJump, pendingLoaded]);

	function jumpToComment(commentId: string) {
		if (!revealComment(commentId)) setPendingJump(commentId);
	}

	function NativeCommentCard({ item, initial = false }: { item: Comment; initial?: boolean }) {
		const emoteCounts = Object.fromEntries(
			item.emotes.flatMap((emote) => {
				const entry = Object.entries(EMOTE_EMOJI).find(([, emoji]) => emoji === emote.content);
				return entry
					? [[entry[0], { authorProfileIds: emote.authorProfileIds, count: emote.count }]]
					: [];
			})
		) as ThreadComment['emoteCounts'];
		return (
			<ThreadCommentCard
				badges={
					<>
						{item.author?.id === detail.author?.id ? (
							<span className='inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium'>
								<Check className='size-3' />
								{m.feedback_author()}
							</span>
						) : null}
						{item.isTeamMember ? <TeamBadge /> : null}
						{feedback.answerCommentId === item.id ? (
							<span className='inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-0.5 text-xs font-medium text-green-700 dark:text-green-400'>
								<Check className='size-3' />
								{m.feedback_answer()}
							</span>
						) : null}
					</>
				}
				className={
					feedback.answerCommentId === item.id
						? 'border-green-500 dark:border-green-600'
						: undefined
				}
				comment={{
					id: item.id,
					author: item.author,
					content: item.content,
					createdAt: item.creationTime,
					updatedTime: item.updatedTime ?? null,
					canDelete: item.canDelete,
					canEdit: item.canEdit,
					emoteCounts,
					replyTo: item.replyTo,
				}}
				currentProfileId={detail.currentProfile?.id}
				dropdownItems={
					<>
						{canEdit && !item.replyFeedbackCommentId && !initial ? (
							<DropdownMenuItem
								onClick={() =>
									void performMutation(() =>
										mutations.setAnswer({
											feedbackId: feedback.id,
											...(feedback.answerCommentId === item.id ? {} : { commentId: item.id }),
										})
									)
								}
							>
								<Check className='size-3.5' />
								{feedback.answerCommentId === item.id
									? m.feedback_unmark_answer()
									: m.feedback_mark_answer()}
							</DropdownMenuItem>
						) : null}
					</>
				}
				isDeleting={busy}
				isUpdating={busy}
				onDelete={(commentId) =>
					void performMutation(
						() => mutations.removeComment({ commentId: commentId as Id<'feedbackComments'> }),
						() => {
							if (replyTo?.id === commentId) setReplyTo(null);
						}
					)
				}
				onReply={
					session.user && !item.replyFeedbackCommentId && !initial
						? () => setReplyTo({ id: item.id, author: item.author })
						: undefined
				}
				onToggleEmote={(commentId, content) =>
					void performMutation(() =>
						mutations.toggleEmote({
							feedbackId: feedback.id,
							feedbackCommentId: commentId as Id<'feedbackComments'>,
							content: EMOTE_EMOJI[content],
						})
					)
				}
				onUpdate={async (commentId, content) => {
					await mutations.updateComment({
						commentId: commentId as Id<'feedbackComments'>,
						content,
					});
				}}
				verb={initial ? m.feedback_opened_this_feedback() : m.feedback_commented()}
			/>
		);
	}

	const relationOptions = candidates.filter(
		(item: { id: Id<'feedback'>; slug: string; status: string; title: string }) =>
			item.id !== feedback.id && !detail.related.some((related) => related.id === item.id)
	);
	const people = [detail.author, ...detail.watchers].flatMap((person, index, all) =>
		person && all.findIndex((other) => other?.id === person.id) === index ? [person] : []
	);
	const actionButtons = (
		<>
			<UpvoteButton
				className='lg:flex-1'
				feedbackId={feedback.id}
				initialCount={feedback.upvotes}
				initialHasUpvoted={detail.hasUpvoted}
				inline
				isAuthenticated={!!session.user}
			/>
			<Button
				className='lg:flex-1'
				disabled={!session.user || busy}
				onClick={() =>
					void performMutation(() => mutations.toggleFollow({ feedbackId: feedback.id }))
				}
				size='lg'
				variant='outline'
			>
				<Bell className='size-4' />
				{detail.following ? m.feedback_unfollow() : m.feedback_follow()}
			</Button>
		</>
	);
	const statusLabel = STATUS_OPTIONS.find((item) => item.value === feedback.status)?.label();
	const sidebarSections = (
		<>
			<div className='flex flex-col'>
				{canEdit ? (
					<PropertySelect
						disabled={busy}
						label={m.feedback_status()}
						onChange={(value) =>
							void performMutation(() =>
								mutations.updateStatus({
									feedbackId: feedback.id,
									status: value as typeof feedback.status,
								})
							)
						}
						options={STATUS_OPTIONS.map((item) => ({
							icon: <StatusIcon colored size='14' status={item.value} />,
							label: item.label(),
							value: item.value,
						}))}
						value={feedback.status}
					/>
				) : (
					<PropertyRow label={m.feedback_status()}>
						<StatusIcon colored size='14' status={feedback.status} />
						{statusLabel}
					</PropertyRow>
				)}
				{canEdit ? (
					<PropertySelect
						disabled={busy}
						label={m.feedback_board()}
						onChange={(value) =>
							void performMutation(() =>
								mutations.updateBoard({
									feedbackId: feedback.id,
									boardId: value as Id<'feedbackBoards'>,
								})
							)
						}
						options={(boards ?? []).map((item: { id: Id<'feedbackBoards'>; name: string }) => ({
							label: item.name,
							value: item.id,
						}))}
						value={feedback.boardId}
					/>
				) : detail.board ? (
					<PropertyRow label={m.feedback_board()}>
						<span className='truncate'>{detail.board.name}</span>
					</PropertyRow>
				) : null}
				{feedback.tags.length || detail.permissions.canManageContent ? (
					<PropertyRow label={m.feedback_labels()}>
						<div className='flex min-w-0 flex-wrap items-center justify-end gap-1'>
							{feedback.tags.map((tag) => (
								<span className='rounded-full border bg-muted/50 px-2 py-0.5 text-xs' key={tag}>
									{tag}
								</span>
							))}
							{detail.permissions.canManageContent ? (
								<LabelsEditor
									busy={busy}
									hasLabels={feedback.tags.length > 0}
									onSave={(next) =>
										performMutation(() =>
											mutations.updateTags({ feedbackId: feedback.id, tags: next.split(',') })
										)
									}
									value={feedback.tags.join(', ')}
								/>
							) : null}
						</div>
					</PropertyRow>
				) : null}
			</div>
			{detail.permissions.canManageContent ? (
				<TeamOnlyBox>
					<div className='flex flex-col'>
						<PropertySelect
							disabled={busy}
							label={m.feedback_priority()}
							onChange={(value) =>
								void performMutation(() =>
									mutations.updatePriority({
										feedbackId: feedback.id,
										priority: value as typeof feedback.priority,
									})
								)
							}
							options={PRIORITY_OPTIONS.map((item) => ({ label: item.label(), value: item.value }))}
							value={feedback.priority}
						/>
						<PropertySelect
							disabled={busy}
							label={m.feedback_assignee()}
							onChange={(value) =>
								void performMutation(() =>
									mutations.updateAssigned({
										feedbackId: feedback.id,
										...(value ? { assignedProfileId: value as Id<'profiles'> } : {}),
									})
								)
							}
							options={[
								{ label: m.feedback_unassigned(), value: '' },
								...assignable
									.filter(Boolean)
									.map((item: { id: Id<'profiles'>; name: string; username: string } | null) => ({
										label: item!.name || item!.username,
										value: item!.id,
									})),
							]}
							value={feedback.assignedProfileId ?? ''}
						/>
						<PropertyRow label={m.feedback_target()}>
							<Button
								className='-mr-1 max-w-48'
								disabled={busy}
								onClick={() => setTargetDrawerOpen(true)}
								size='sm'
								type='button'
								variant='outline'
							>
								<Calendar className='size-3.5' />
								<span className='truncate'>
									{formatFeedbackTarget(feedback.target, feedback.targetGranularity)}
								</span>
							</Button>
						</PropertyRow>
					</div>
					<SidebarGroup className='mt-2' title={m.feedback_related()}>
						<div className='flex flex-col'>
							{detail.related.map((item) => (
								<div className='group flex items-center gap-1' key={item.id}>
									<Link
										className='flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1.5 transition-colors hover:bg-muted/50'
										params={{ org: params.org, project: params.project, slug: item.slug }}
										preload='intent'
										to='/@{$org}/$project/feedback/$slug'
									>
										<StatusIcon colored size='14' status={item.status as typeof feedback.status} />
										<span className='flex-1 truncate text-sm'>{item.title}</span>
									</Link>
									<Button
										aria-label={m.common_remove()}
										disabled={busy}
										onClick={() =>
											void performMutation(() =>
												mutations.removeRelation({
													feedbackId: feedback.id,
													relatedFeedbackId: item.id,
												})
											)
										}
										size='icon-sm'
										variant='ghost'
									>
										<X className='size-3.5' />
									</Button>
								</div>
							))}
							{relationOptions.length ? (
								<Select
									disabled={busy}
									items={relationOptions.map((item: { id: Id<'feedback'>; title: string }) => ({
										label: item.title,
										value: item.id,
									}))}
									onValueChange={(next) => {
										if (!next) return;
										void performMutation(() =>
											mutations.addRelation({
												feedbackId: feedback.id,
												relatedFeedbackId: next as Id<'feedback'>,
											})
										);
									}}
									value=''
								>
									<SelectTrigger
										aria-label={m.feedback_related_select()}
										className='-ml-1 h-7 w-fit gap-1.5 border-transparent bg-transparent px-1 text-xs text-muted-foreground shadow-none hover:bg-accent dark:bg-transparent [&>svg:last-child]:hidden'
										size='sm'
									>
										<Plus className='size-3' />
										{m.feedback_related_select()}
									</SelectTrigger>
									<SelectContent>
										{relationOptions.map(
											(item: { id: Id<'feedback'>; status: string; title: string }) => (
												<SelectItem key={item.id} value={item.id}>
													<StatusIcon
														colored
														size='14'
														status={item.status as typeof feedback.status}
													/>
													{item.title}
												</SelectItem>
											)
										)}
									</SelectContent>
								</Select>
							) : null}
						</div>
					</SidebarGroup>
					<NativeGithubConnections
						feedbackId={feedback.id}
						orgSlug={params.org}
						projectSlug={params.project}
						canManage={projectData.project.visibility !== 'archived'}
					/>
				</TeamOnlyBox>
			) : null}
			{people.length ? (
				<SidebarGroup title={m.feedback_people()}>
					<PeopleStack overflow={Math.max(0, people.length - 8)} people={people.slice(0, 8)} />
				</SidebarGroup>
			) : null}
		</>
	);
	const canDelete = detail.permissions.canManageContent;
	const actionsMenu =
		canMoveToForum || canDelete ? (
			<DetailActionsMenu>
				{canMoveToForum ? (
					<DropdownMenuItem onClick={() => setMoveOpen(true)}>
						<MessagesSquare className='size-4' />
						{m.feedback_move_to_forum()}
					</DropdownMenuItem>
				) : null}
				{canMoveToForum && canDelete ? <DropdownMenuSeparator /> : null}
				{canDelete ? (
					<DropdownMenuItem
						onClick={() => {
							if (window.confirm(m.feedback_delete_description()))
								void performMutation(
									() => mutations.removeFeedback({ feedbackId: feedback.id }),
									() =>
										navigate({
											to: '/@{$org}/$project/feedback',
											params: { org: params.org, project: params.project },
										}),
									m.feedback_delete_failed()
								);
						}}
						variant='destructive'
					>
						<Trash2 className='size-4' />
						{m.common_delete()}
					</DropdownMenuItem>
				) : null}
			</DetailActionsMenu>
		) : null;
	return (
		<div className='flex flex-1 flex-col'>
			<FeedbackTargetDrawer
				currentGranularity={feedback.targetGranularity}
				currentTarget={feedback.target}
				isSaving={busy}
				onOpenChange={setTargetDrawerOpen}
				onSave={async (value) => {
					setError(null);
					setBusy(true);
					try {
						await mutations.updateTarget({ feedbackId: feedback.id, ...(value ?? {}) });
					} catch (mutationError) {
						setError(localizeError(mutationError, m.feedback_target_save_failed()));
						throw mutationError;
					} finally {
						setBusy(false);
					}
				}}
				open={targetDrawerOpen}
			/>
			{/* Stays mounted while the move lands, so it can navigate to the new topic. */}
			{detail.permissions.canManageContent ? (
				<MoveToForumDialog
					feedbackId={feedback.id}
					onOpenChange={setMoveOpen}
					open={moveOpen}
					projectId={projectData.project.id}
				/>
			) : null}
			<div className='border-b'>
				<div className='container flex items-start gap-4 pt-10 pb-6 [--max-width:52rem] lg:[--max-width:75rem]'>
					<div className='mt-1'>
						<StatusIcon colored size='28' status={feedback.status} />
					</div>
					<div className='flex flex-1 flex-col gap-2'>
						{editTitle ? (
							<div className='flex gap-2'>
								<Input value={title} onChange={(event) => setTitle(event.target.value)} />
								<Button
									disabled={busy}
									onClick={() =>
										void performMutation(
											() => mutations.updateTitle({ feedbackId: feedback.id, title }),
											() => setEditTitle(false),
											m.feedback_title_save_failed()
										)
									}
								>
									{m.common_save()}
								</Button>
							</div>
						) : canEdit ? (
							<button
								type='button'
								className='group -mx-3 -my-1.5 rounded-lg px-3 py-1.5 text-left hover:bg-accent'
								onClick={() => setEditTitle(true)}
							>
								<h1 className='text-xl md:text-3xl'>{feedback.title}</h1>
							</button>
						) : (
							<h1 className='text-xl md:text-3xl'>{feedback.title}</h1>
						)}
						<div className='text-sm text-muted-foreground' suppressHydrationWarning>
							{feedback.status === 'open' ? m.feedback_opened() : m.feedback_updated()}{' '}
							{formatTimestamp(feedback.createdAt)} · {feedback.upvotes}{' '}
							{m.feedback_upvote_count({ count: feedback.upvotes })}
							{canEdit ? (
								<span className='md:hidden'>
									{' · '}
									<button
										className='font-medium text-foreground underline underline-offset-2'
										onClick={() => setEditTitle(true)}
										type='button'
									>
										{m.feedback_edit_title()}
									</button>
								</span>
							) : null}
						</div>
					</div>
					{actionsMenu}
				</div>
			</div>
			<div className='container flex flex-1 flex-col [--max-width:52rem] lg:[--max-width:75rem]'>
				<div className='flex flex-1 flex-col gap-6 lg:grid lg:grid-cols-12 lg:gap-8'>
					<aside className='hidden lg:order-last lg:col-span-4 lg:block lg:border-l lg:border-border/75 lg:py-8'>
						<div className='flex flex-col gap-6 lg:sticky lg:top-4 lg:pl-8'>
							<div className='flex gap-2'>{actionButtons}</div>
							{sidebarSections}
						</div>
					</aside>
					<main className='min-w-0 lg:col-span-8'>
						<div className='flex items-center gap-2 py-4 lg:hidden'>
							{actionButtons}
							<ResponsiveSideDrawer open={metadataDrawerOpen} onOpenChange={setMetadataDrawerOpen}>
								<ResponsiveSideDrawerTrigger
									render={<Button className='ml-auto' size='lg' variant='outline' />}
								>
									<Info className='size-4' />
									{m.feedback_details()}
								</ResponsiveSideDrawerTrigger>
								<ResponsiveSideDrawerContent>
									<ResponsiveSideDrawerHeader icon={<Info />} title={m.feedback_details()} />
									<ResponsiveSideDrawerBody className='flex flex-col gap-6'>
										{sidebarSections}
									</ResponsiveSideDrawerBody>
								</ResponsiveSideDrawerContent>
							</ResponsiveSideDrawer>
						</div>
						{error ? (
							<p
								aria-live='polite'
								className='rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive'
								role='alert'
							>
								{error}
							</p>
						) : null}
						<div className='flex flex-col gap-4 py-8'>
							<div className='flex w-full items-center border-b pb-2'>
								<h2 className='flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase'>
									<MessageSquare className='size-3.5' />
									{m.feedback_discussion()}
								</h2>
							</div>
							<CommentEditorProvider onJumpToComment={jumpToComment}>
								<ul
									className={`relative flex flex-col gap-6 ${timeline.length ? 'before:absolute before:top-0 before:bottom-0 before:left-[33px] before:z-0 before:border-r before:border-border' : ''}`}
								>
									{detail.firstComment ? (
										<NativeCommentCard item={detail.firstComment} initial />
									) : null}
									{cursor ? (
										<li className='relative z-10'>
											<Button variant='outline' disabled={busy} onClick={() => void loadMore()}>
												{busy ? m.feedback_loading_comments() : m.feedback_show_more_comments()}
											</Button>
										</li>
									) : null}
									{timeline.map((item, index) =>
										item.type === 'comment' ? (
											<NativeCommentCard key={item.data.id} item={item.data} />
										) : (
											<FeedbackEventItem
												key={item.data.id}
												event={{
													id: item.data.id,
													actor: item.data.actor,
													createdAt: item.creationTime,
													eventType: item.data.eventType,
													metadata: item.data.metadata,
													topic: item.data.topic,
												}}
												isLast={index === timeline.length - 1}
											/>
										)
									)}
								</ul>
								<CommentForm
									isAuthenticated={!!session.user}
									isSubmitting={busy}
									onCancelReply={() => setReplyTo(null)}
									onSubmit={submitComment}
									placeholder={m.feedback_leave_comment()}
									redirectTo={`/@${params.org}/${params.project}/feedback/${params.slug}`}
									replyTo={replyTo}
									signedOut='rich'
									submitLabel={m.feedback_post_comment()}
								/>
							</CommentEditorProvider>
						</div>
					</main>
				</div>
			</div>
		</div>
	);
}

// Labels are a comma-separated list, edited in a small popover next to them.
function LabelsEditor({
	busy,
	hasLabels,
	onSave,
	value,
}: {
	busy: boolean;
	hasLabels: boolean;
	onSave: (value: string) => Promise<unknown>;
	value: string;
}) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState(value);

	return (
		<Popover
			onOpenChange={(next) => {
				setOpen(next);
				if (next) setDraft(value);
			}}
			open={open}
		>
			<PopoverTrigger asChild>
				<Button
					aria-label={m.feedback_edit_labels()}
					className='text-muted-foreground'
					size='icon-sm'
					title={m.feedback_edit_labels()}
					variant='ghost'
				>
					{hasLabels ? <Pencil className='size-3' /> : <Plus className='size-3.5' />}
				</Button>
			</PopoverTrigger>
			<PopoverContent align='end' className='w-72 p-2'>
				<form
					className='flex gap-2'
					onSubmit={(event) => {
						event.preventDefault();
						void onSave(draft).then(() => setOpen(false));
					}}
				>
					<Input
						aria-label={m.feedback_labels()}
						autoFocus
						disabled={busy}
						onChange={(event) => setDraft(event.target.value)}
						placeholder={m.feedback_labels_placeholder()}
						value={draft}
					/>
					<Button disabled={busy} type='submit'>
						{m.common_save()}
					</Button>
				</form>
			</PopoverContent>
		</Popover>
	);
}
