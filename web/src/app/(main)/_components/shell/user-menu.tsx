/**
 * user-menu.tsx：顶部右侧头像菜单。
 *
 * 新导航把「系统」这类低频入口从一级栏移到这里（系统配置 / 通知推送），
 * 同时保留修改密码、版本信息与退出登录。头像本身只占 32px，
 * 不再在最右侧铺一整块用户信息。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { BellRingIcon, CheckIcon, InfoIcon, KeyRoundIcon, LogOutIcon, Settings2Icon } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCurrentUser } from "@/hooks/use-current-user";
import { auth } from "@/lib/auth";
import { getInitials } from "@/lib/utils";

import { ChangePasswordDialog } from "../sidebar/change-password-dialog";

export function UserMenu({ version }: { version?: string }) {
  const user = useCurrentUser();
  const [pwOpen, setPwOpen] = React.useState(false);

  function handleLogout() {
    auth.clearToken();
    // 硬跳转：让浏览器用已清除的 cookie 发起全新请求。
    window.location.href = "/login";
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="rounded-full ring-offset-background transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            aria-label="账号菜单"
          >
            <Avatar className="size-8 rounded-full border border-border/60">
              <AvatarImage src={user.avatar || undefined} alt={user.name} />
              <AvatarFallback className="rounded-full text-xs">{getInitials(user.name)}</AvatarFallback>
            </Avatar>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-60 rounded-lg" side="bottom" align="end" sideOffset={6}>
          <DropdownMenuLabel className="p-0 font-normal">
            <div className="flex items-center gap-2.5 px-1 py-1.5">
              <Avatar className="size-9 rounded-full">
                <AvatarImage src={user.avatar || undefined} alt={user.name} />
                <AvatarFallback className="rounded-full text-xs">{getInitials(user.name)}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">{user.name}</span>
                <span className="truncate text-muted-foreground text-xs capitalize">{user.role}</span>
              </div>
              <CheckIcon className="size-4 text-primary" aria-hidden="true" />
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/system/settings">
              <Settings2Icon />
              系统配置
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/system/notify">
              <BellRingIcon />
              通知推送
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setPwOpen(true)}>
            <KeyRoundIcon />
            修改密码
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled className="text-muted-foreground">
            <InfoIcon />
            版本 {version ? version : "dev"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
            <LogOutIcon />
            退出登录
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangePasswordDialog open={pwOpen} onOpenChange={setPwOpen} />
    </>
  );
}
