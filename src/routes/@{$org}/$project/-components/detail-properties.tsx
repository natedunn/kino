import type { ReactNode } from 'react';

import { Link } from '@tanstack/react-router';
import { EyeOff, MoreHorizontal } from 'lucide-react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import * as m from '@/paraglide/messages.js';

// Shared pieces for the Feedback and Forum detail sidebars. Everyone sees the
// same page: properties read as plain values and turn into selects for people
// who can change them, team-only data sits in one labelled box, and page
// actions live in the header's ⋯ menu.

export function SidebarGroup({
	children,
	className,
	title,
	trailing,
}: {
	children: ReactNode;
	className?: string;
	title: string;
	trailing?: ReactNode;
}) {
	return (
		<section className={cn('flex flex-col gap-1.5', className)}>
			<h3 className='flex items-center gap-2 text-xs font-semibold text-muted-foreground'>
				{title}
				{trailing ? (
					<span className='ml-auto flex items-center gap-1 font-medium'>{trailing}</span>
				) : null}
			</h3>
			{children}
		</section>
	);
}

/** Data only the project team sees, marked as such so nobody mistakes it for public. */
export function TeamOnlyBox({ children, title }: { children: ReactNode; title?: string }) {
	return (
		<SidebarGroup
			className='gap-2 rounded-xl border border-dashed border-foreground/20 bg-foreground/[0.025] p-3'
			title={title ?? m.detail_team()}
			trailing={
				<Tooltip>
					<TooltipTrigger asChild delay={100}>
						<span className='flex cursor-default items-center gap-1'>
							<EyeOff aria-hidden='true' className='size-3' />
							{m.detail_team_only()}
						</span>
					</TooltipTrigger>
					<TooltipContent>{m.detail_team_only_hint()}</TooltipContent>
				</Tooltip>
			}
		>
			{children}
		</SidebarGroup>
	);
}

export function PropertyRow({ children, label }: { children: ReactNode; label: string }) {
	return (
		<div className='flex min-h-9 items-center justify-between gap-3 text-sm'>
			<span className='shrink-0 text-muted-foreground'>{label}</span>
			<div className='flex min-w-0 items-center justify-end gap-1.5 text-right'>{children}</div>
		</div>
	);
}

export type PropertyOption = { icon?: ReactNode; label: string; value: string };

/** A property row whose value is a compact select, for people who can change it. */
export function PropertySelect({
	disabled,
	label,
	onChange,
	options,
	placeholder,
	value,
}: {
	disabled?: boolean;
	label: string;
	onChange: (value: string) => void;
	options: Array<PropertyOption>;
	placeholder?: string;
	value: string;
}) {
	return (
		<PropertyRow label={label}>
			<Select
				disabled={disabled}
				items={options.map((option) => ({ label: option.label, value: option.value }))}
				onValueChange={(next) => {
					if (next !== null && next !== value) onChange(next);
				}}
				value={value}
			>
				<SelectTrigger aria-label={label} className='-mr-1 max-w-48 min-w-0' size='sm'>
					<SelectValue placeholder={placeholder} />
				</SelectTrigger>
				<SelectContent>
					{options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.icon}
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</PropertyRow>
	);
}

type Person = { id: string; imageUrl?: string | null; username: string };

/** Overlapping avatars linking to profiles, with a count for the rest. */
export function PeopleStack({
	overflow = 0,
	people,
}: {
	overflow?: number;
	people: Array<Person>;
}) {
	return (
		<div className='flex items-center'>
			{people.map((person) => (
				<Tooltip key={person.id}>
					<TooltipTrigger asChild delay={100}>
						<Link
							aria-label={`@${person.username}`}
							className='-ml-1.5 rounded-full first:ml-0'
							params={{ username: person.username }}
							to='/u/$username'
						>
							<Avatar className='size-7 border-2 border-background' fallbackName={person.username}>
								<AvatarImage alt={person.username} src={person.imageUrl ?? undefined} />
								<AvatarFallback />
							</Avatar>
						</Link>
					</TooltipTrigger>
					<TooltipContent>@{person.username}</TooltipContent>
				</Tooltip>
			))}
			{overflow > 0 ? (
				<span className='ml-2 text-xs text-muted-foreground tabular-nums'>+{overflow}</span>
			) : null}
		</div>
	);
}

/** The header's ⋯ menu: page actions for the people allowed to take them. */
export function DetailActionsMenu({ children }: { children: ReactNode }) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					aria-label={m.feedback_more_actions()}
					className='shrink-0'
					size='icon'
					variant='ghost'
				>
					<MoreHorizontal className='size-4' />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align='end' className='min-w-48'>
				{children}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
