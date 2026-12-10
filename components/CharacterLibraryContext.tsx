"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Context,
  type ReactNode,
} from "react";

import CharacterLibraryDrawer from "@/components/CharacterLibraryDrawer";
import {
  listCharacters,
  type LibraryCharacter,
} from "@/lib/character-library";

type ApplyHandler = (entry: LibraryCharacter, targetId: string | null) => void;

/** 打开抽屉时指定这次「取用」要落到哪张卡；没有 id 时按向导的兜底规则。 */
export interface LibraryApplyTarget {
  id: string | null;
  label: string;
}

interface CharacterLibraryContextValue {
  characters: LibraryCharacter[];
  refresh: () => void;
  openDrawer: (target?: LibraryApplyTarget) => void;
  closeDrawer: () => void;
  isOpen: boolean;
  /** 向导第 3 步注册进来；其它步骤/页面为 null。参数是库里那条。 */
  registerApply: (handler: ApplyHandler | null) => void;
  applyEntry: (entry: LibraryCharacter) => boolean;
  canApply: boolean;
  /** 抽屉里显示的「将导入到：…」。 */
  targetLabel: string | null;
}

const CharacterLibraryContext: Context<CharacterLibraryContextValue | null> =
  createContext<CharacterLibraryContextValue | null>(null);

export function useCharacterLibrary(): CharacterLibraryContextValue {
  const value = useContext(CharacterLibraryContext);
  if (!value) {
    throw new Error("useCharacterLibrary 必须放在 CharacterLibraryProvider 里。");
  }
  return value;
}

/**
 * 人物库的共享状态：抽屉挂在根布局，取用却要写回向导里的卡片。
 * 只在客户端读 localStorage；读失败时列表为空，不抛异常。
 */
export default function CharacterLibraryProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [characters, setCharacters] = useState<LibraryCharacter[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [applyTarget, setApplyTarget] = useState<LibraryApplyTarget | null>(
    null,
  );
  const [applyHandler, setApplyHandler] = useState<{
    fn: ApplyHandler;
  } | null>(null);

  const refresh = useCallback(() => {
    try {
      setCharacters(listCharacters());
    } catch {
      setCharacters([]);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const openDrawer = useCallback((target?: LibraryApplyTarget) => {
    setApplyTarget(target ?? null);
    setIsOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setIsOpen(false);
    // 每次关闭都清掉目标，下一次点顶部按钮不会串到上一张卡。
    setApplyTarget(null);
  }, []);

  const registerApply = useCallback((handler: ApplyHandler | null) => {
    setApplyHandler(handler ? { fn: handler } : null);
  }, []);

  const applyEntry = useCallback(
    (entry: LibraryCharacter) => {
      if (!applyHandler) {
        return false;
      }
      applyHandler.fn(entry, applyTarget?.id ?? null);
      setApplyTarget(null);
      return true;
    },
    [applyHandler, applyTarget],
  );

  const value = useMemo(
    () => ({
      characters,
      refresh,
      openDrawer,
      closeDrawer,
      isOpen,
      registerApply,
      applyEntry,
      canApply: applyHandler !== null,
      targetLabel: applyTarget?.label ?? null,
    }),
    [
      characters,
      refresh,
      openDrawer,
      closeDrawer,
      isOpen,
      registerApply,
      applyEntry,
      applyHandler,
      applyTarget,
    ],
  );

  return (
    <CharacterLibraryContext.Provider value={value}>
      {children}
      <CharacterLibraryDrawer />
    </CharacterLibraryContext.Provider>
  );
}
