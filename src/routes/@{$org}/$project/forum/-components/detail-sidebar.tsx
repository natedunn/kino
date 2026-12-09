import type { FunctionReturnType } from 'convex/server';
import type { Id } from '../../../../../../convex/native/_generated/dataModel';

import { useState } from 'react';
import { convexQuery } from '@convex-dev/react-query';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { ArrowRightLeft, Bell, BellOff, Lock, LockOpen, Pin, PinOff, Trash2 } from 'lucide-react';

import { BoardIcon } from '@/components/board-icon';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useAuthSession } from '@/lib/auth/auth-client';
import { localizeError } from '@/lib/errors';
import * as m from '@/paraglide/messages.js';

import {
	DetailActionsMenu,
	PeopleStack,
	PropertyRow,
	PropertySelect,
	SidebarGroup,
	TeamOnlyBox,
} from '../../-components/detail-properties';
import { api as nativeApi } from '../../../../../../convex/native/_generated/api';
import { DetailConvertDialog } from './detail-convert-dialog';
import { DetailLinks } from './detail-links';
import { SimilarTopicList } from './similar-topics';

const ROUTE = '/@{$org}/$project/forum/$slug/' as const;

export type TopicDetail = NonNullable<FunctionReturnType<typeof nativeApi.forum.detail>>;
type CategoryOption = NonNullable<
	FunctionReturnType<typeof nativeApi.forum.viewerAccess>
>['categories'][number];
type OnError = (message: string | null) => void;

// Follow/unfollow for signed-in viewers; signed-out viewers get a sign-in link
// that returns them here.
export function DetailFollowButton({
	className,
	detail,
	onError,
}: {
	className?: string;
	detail: TopicDetail;
	onError: OnError;
}) {
	const params = useParams({ from: ROUTE });
	const session = useAuthSession();
	const toggleFollow = useMutation(nativeApi.forum.toggleFollow);
	const [busy, setBusy] = useState(false);
	const label = detail.viewerFollowing ? m.forum_detail_unfollow() : m.forum_detail_follow();

	if (!session.user) {
		return (
			<Button asChild className={className} size='lg' variant='outline'>
				<Link
					search={
						{
							redirect: `/@${params.org}/${params.project}/forum/${params.slug}`,
						} as never
					}
					to='/auth'
				>
					<Bell className='size-4' />
					{m.forum_detail_follow()}
				</Link>
			</Button>
		);
	}

	return (
		<Button
			className={className}
			disabled={busy || !detail.writable}
			onClick={async () => {
				onError(null);
				setBusy(true);
				try {
					await toggleFollow({ topicId: detail.topic.id });
				} catch (mutationError) {
					onError(localizeError(mutationError, m.forum_detail_follow_failed()));
				} finally {
					setBusy(false);
				}
			}}
			size='lg'
			variant='outline'
		>
			{detail.viewerFollowing ? <BellOff className='size-4' /> : <Bell className='size-4' />}
			{label}
		</Button>
	);
}

// The header's ⋯ menu: pin, lock, convert and delete, for whoever may.
export function DetailTopicActions({
	detail,
	onError,
	projectId,
}: {
	detail: TopicDetail;
	onError: OnError;
	projectId: Id<'projects'>;
}) {
	const params = useParams({ from: ROUTE });
	const navigate = useNavigate();
	const mutations = {
		remove: useMutation(nativeApi.forum.remove),
		setLocked: useMutation(nativeApi.forum.setLocked),
		setPinned: useMutation(nativeApi.forum.setPinned),
	};
	const [convertOpen, setConvertOpen] = useState(false);
	const topic = detail.topic;
	// Already converted: the notice in the thread links to the feedback.
	const canConvert = detail.canModerate && !detail.convertedTo;
	if (!detail.canModerate && !detail.canDelete) return null;

	async function run(operation: () => Promise<unknown>, fallback: string) {
		onError(null);
		try {
			await operation();
			return true;
		} catch (mutationError) {
			onError(localizeError(mutationError, fallback));
			return false;
		}
	}

	async function deleteTopic() {
		if (!window.confirm(m.forum_delete_confirm())) return;
		const removed = await run(
			() => mutations.remove({ topicId: topic.id }),
			m.forum_delete_failed()
		);
		if (removed)
			await navigate({
				params: { org: params.org, project: params.project },
				to: '/@{$org}/$project/forum',
			});
	}

	return (
		<>
			<DetailActionsMenu>
				{detail.canModerate ? (
					<>
						<DropdownMenuItem
							onClick={() =>
								void run(
									() => mutations.setPinned({ topicId: topic.id, pinned: !topic.pinned }),
									m.forum_detail_pin_failed()
								)
							}
						>
							{topic.pinned ? <PinOff className='size-4' /> : <Pin className='size-4' />}
							{topic.pinned ? m.forum_detail_unpin() : m.forum_detail_pin()}
						</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() =>
								void run(
									() => mutations.setLocked({ topicId: topic.id, locked: !topic.locked }),
									m.forum_detail_lock_failed()
								)
							}
						>
							{topic.locked ? <LockOpen className='size-4' /> : <Lock className='size-4' />}
							{topic.locked ? m.forum_detail_unlock() : m.forum_detail_lock()}
						</DropdownMenuItem>
						{canConvert ? (
							<DropdownMenuItem onClick={() => setConvertOpen(true)}>
								<ArrowRightLeft className='size-4' />
								{m.forum_detail_convert()}
							</DropdownMenuItem>
						) : null}
					</>
				) : null}
				{detail.canModerate && detail.canDelete ? <DropdownMenuSeparator /> : null}
				{detail.canDelete ? (
					<DropdownMenuItem onClick={() => void deleteTopic()} variant='destructive'>
						<Trash2 className='size-4' />
						{m.forum_delete()}
					</DropdownMenuItem>
				) : null}
			</DetailActionsMenu>
			{/* Outside the menu, so it stays open once the menu closes. */}
			{canConvert ? (
				<DetailConvertDialog
					topicId={topic.id}
					onOpenChange={setConvertOpen}
					open={convertOpen}
					projectId={projectId}
				/>
			) : null}
		</>
	);
}

export function DetailSidebarSections({
	categories,
	detail,
	onError,
}: {
	categories: Array<CategoryOption>;
	detail: TopicDetail;
	onError: OnError;
}) {
	const params = useParams({ from: ROUTE });
	const setCategory = useMutation(nativeApi.forum.setCategory);
	const [busy, setBusy] = useState(false);
	const topic = detail.topic;
	const similar = useQuery(
		convexQuery(nativeApi.forumSimilar.similarTopics, { topicId: topic.id })
	).data;
	// Authors can only move into categories they can post in; keep the current
	// one listed so the select always shows it.
	const categoryOptions = categories.filter(
		(category) => category.canPost || category.id === detail.category?.id
	);
	// The query already drops missing profiles; narrow the nullable validator type.
	const participants = detail.participants.profiles.flatMap((profile) =>
		profile ? [profile] : []
	);

	async function moveTo(categoryId: string) {
		onError(null);
		setBusy(true);
		try {
			await setCategory({
				topicId: topic.id,
				categoryId: categoryId as Id<'forumCategories'>,
			});
		} catch (mutationError) {
			onError(localizeError(mutationError, m.forum_detail_category_failed()));
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<div className='flex flex-col'>
				{detail.canMove && categoryOptions.length ? (
					<PropertySelect
						disabled={busy}
						label={m.forum_detail_category()}
						onChange={(next) => void moveTo(next)}
						options={categoryOptions.map((category) => ({
							icon: <BoardIcon className='size-3.5' icon={category.icon} name={category.name} />,
							label: category.name,
							value: category.id,
						}))}
						placeholder={m.forum_detail_category_none()}
						value={detail.category?.id ?? ''}
					/>
				) : (
					<PropertyRow label={m.forum_detail_category()}>
						{detail.category ? (
							<Link
								className='link-text flex min-w-0 items-center gap-1.5'
								params={{ org: params.org, project: params.project }}
								search={{ category: detail.category.slug }}
								to='/@{$org}/$project/forum'
							>
								<BoardIcon
									className='size-3.5 shrink-0'
									icon={detail.category.icon}
									name={detail.category.name}
								/>
								<span className='truncate'>{detail.category.name}</span>
							</Link>
						) : (
							<span className='text-muted-foreground'>{m.forum_detail_category_none()}</span>
						)}
					</PropertyRow>
				)}
			</div>
			{detail.canModerate ? (
				<TeamOnlyBox title={m.forum_detail_related()}>
					<DetailLinks canManage topicId={topic.id} links={detail.links} />
				</TeamOnlyBox>
			) : null}
			{participants.length ? (
				<SidebarGroup title={m.forum_detail_participants()}>
					<PeopleStack
						overflow={detail.participants.total - participants.length}
						people={participants}
					/>
				</SidebarGroup>
			) : null}
			{similar?.length ? (
				<SidebarGroup title={m.forum_similar_topics()}>
					<div className='-mx-1'>
						<SimilarTopicList
							items={similar}
							params={{ org: params.org, project: params.project }}
						/>
					</div>
				</SidebarGroup>
			) : null}
		</>
	);
}
