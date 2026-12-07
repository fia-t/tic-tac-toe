"use client";
import { ResultPopup, useRoundSummary } from "@game/components/ResultPopup";
import React, { useRef, useState, useMemo } from "react";
import styled from "styled-components";
import {
    UltimateBoardContainer,
    MiniBoardWrapper,
    MiniCell,
    MiniBoardDimOverlay,
    MiniBoardResultOverlay,
    MiniBoardDrawLabel,
    hintedCell,
} from "@game/components/gameStyles";
import { GameScreen } from "@game/components/GameScreen";
import { GamePiece, WinningHighlight } from "@game/components/GamePiece";
import { UltimateRulesModal, useUltimateRules } from "@game/components/UltimateRules";
import { trackEvent } from "@game/lib/firebase";
import { Theme } from "@game/lib/themes";
import { logGameResult } from "@game/lib/gameLog";
import {
    Grid3,
    createEmptyGrid,
    getGridWinner,
    isGridFull,
    findWinningCell,
    pickHeuristicCell,
    countMarker,
    winningIndexSet,
} from "@game/components/gameLogic";
import { useT } from "@game/lib/i18n";
import { Difficulty, getDifficulty, shouldBlunder } from "@game/lib/difficulty";
import { pickMasterUltimatePositional, randomFreeCell } from "@game/components/aiLevels";
import { playSound } from "@game/lib/sound";
import { TIMER_SECONDS, effectiveModifier, useModifierChoice } from "@game/lib/modifiers";
import { getDailyRun } from "@game/lib/daily";
import { isEmbed } from "@game/lib/embed";
import { useMoveTimer } from "@game/components/MoveTimer";
import { CoinToss, useBotCoinToss } from "@game/components/CoinToss";

const HintMiniCell = styled(MiniCell)<{ $hint: boolean }>`
    ${({ $hint }) => ($hint ? hintedCell : "")}
`;

// Результат кожного з 9 малих полів: хто його забрав, чи нічия, чи гра в ньому ще триває.
type MetaResult = "X" | "O" | "draw" | null;

// Позиція перед ходом гравця - для бустера "Скасувати хід".
type Snapshot = { boards: Grid3[]; miniResults: MetaResult[]; activeBoard: number | null };

type DifficultProps = {
    setGameMode: (mode: "traditional" | "difficult" | "five") => void;
    theme: Theme;
    themeReady: boolean;
    humanName: string | null;
    onRoomReady: (roomId: string) => void;
    onBeforeFriendOpen?: () => Promise<boolean>;
    // "До меню" у вікні результату.
    onMenu?: () => void;
    // Виклик дня показує власну картку результату замість звичайного попапу.
    hideResultPopup?: boolean;
};

// Перетворює 9 результатів малих полів у "велику" сітку 3x3,
// щоб перевіряти перемогу на великому полі тими самими функціями, що й на малому.
const toMetaGrid = (results: MetaResult[], playerMarker: string, aiMarker: string): Grid3 => {
    const grid = createEmptyGrid();
    results.forEach((result, index) => {
        const row = Math.floor(index / 3);
        const col = index % 3;
        grid[row][col] = result === "X" ? playerMarker : result === "O" ? aiMarker : null;
    });
    return grid;
};

// Порядок переваги при виборі малого поля, коли гравець може ходити куди завгодно:
// центральне поле найсильніше, потім кути, потім краї.
// Результати 9 малих полів у форматі encodeGrid ("D" - нічия в малому полі).
const ultimateGrid = (results: MetaResult[]): string =>
    [0, 1, 2].map((r) => results.slice(r * 3, r * 3 + 3).map((v) => (v === "draw" ? "D" : v ?? ".")).join("")).join("/");

const boardOrderPreference = [4, 0, 2, 6, 8, 1, 3, 5, 7];

const pickAiMove = (
    boards: Grid3[],
    miniResults: MetaResult[],
    activeBoard: number | null,
    playerMarker: string,
    aiMarker: string,
    difficulty: Difficulty
): [number, number, number] | null => {
    const candidateBoards =
        activeBoard !== null
            ? [activeBoard]
            : miniResults.reduce<number[]>((acc, result, index) => {
                  if (result === null) acc.push(index);
                  return acc;
              }, []);

    if (candidateBoards.length === 0) return null;

    // Легкий: інколи випадковий дозволений хід.
    if (shouldBlunder(difficulty)) {
        const boardIndex = candidateBoards[Math.floor(Math.random() * candidateBoards.length)];
        const cell = randomFreeCell(boards[boardIndex]);
        if (cell) return [boardIndex, cell[0], cell[1]];
    }

    // 1. Хід, який одразу вирішує всю гру на користь ШІ
    for (const boardIndex of candidateBoards) {
        const cell = findWinningCell(boards[boardIndex], aiMarker);
        if (!cell) continue;
        const hypothetical = miniResults.map((result, index): MetaResult => (index === boardIndex ? "O" : result));
        if (getGridWinner(toMetaGrid(hypothetical, playerMarker, aiMarker)) === aiMarker) {
            return [boardIndex, cell[0], cell[1]];
        }
    }

    // 2. Виграти будь-яке мале поле
    for (const boardIndex of candidateBoards) {
        const cell = findWinningCell(boards[boardIndex], aiMarker);
        if (cell) return [boardIndex, cell[0], cell[1]];
    }

    // 3. Заблокувати перемогу гравця в малому полі
    for (const boardIndex of candidateBoards) {
        const cell = findWinningCell(boards[boardIndex], playerMarker);
        if (cell) return [boardIndex, cell[0], cell[1]];
    }

    // 4. Заблокувати перемогу гравця на великому полі (у гравця 2 поля в лінії з 3)
    const metaThreat = findWinningCell(toMetaGrid(miniResults, playerMarker, aiMarker), playerMarker);
    if (metaThreat) {
        const threatIndex = metaThreat[0] * 3 + metaThreat[1];
        if (candidateBoards.includes(threatIndex)) {
            const cell = pickHeuristicCell(boards[threatIndex]);
            if (cell) return [threatIndex, cell[0], cell[1]];
        }
    }

    // 5. Майстер: хід, що не відправляє гравця у вигідне йому поле.
    if (difficulty === "master") {
        const safest = pickMasterUltimatePositional(boards, miniResults, candidateBoards, aiMarker, playerMarker);
        if (safest) return safest;
    }

    // 5. Позиційний вибір: центральне поле, потім кутові, потім будь-яке доступне
    const orderedCandidates = boardOrderPreference.filter((index) => candidateBoards.includes(index));
    for (const boardIndex of orderedCandidates) {
        const cell = pickHeuristicCell(boards[boardIndex]);
        if (cell) return [boardIndex, cell[0], cell[1]];
    }

    return null;
};

export const DifficultTicTacToe: React.FC<DifficultProps> = ({
    setGameMode,
    theme,
    themeReady,
    humanName,
    onRoomReady,
    onBeforeFriendOpen,
    onMenu,
    hideResultPopup = false,
}) => {
    const t = useT();
    const modifierChoice = useModifierChoice();
    const rules = useUltimateRules();
    // Нова партія; головоломка кампанії - зі стартовими фішками (індекс 0-80 = поле * 9 + клітинка),
    // малі поля, які вони вже виграли, - одразу закриті.
    const newGame = (): { boards: Grid3[]; mini: MetaResult[] } => {
        const boards = Array.from({ length: 9 }, createEmptyGrid);
        const template = getDailyRun()?.template;
        if (template?.mode !== "difficult" || !template.preset) return { boards, mini: Array(9).fill(null) };
        const put = (i: number, marker: string) => (boards[Math.floor(i / 9)][Math.floor((i % 9) / 3)][i % 3] = marker);
        template.preset.X.forEach((i) => put(i, theme.xMarkerUrl));
        template.preset.O.forEach((i) => put(i, theme.oMarkerUrl));
        const mini = boards.map((grid): MetaResult => {
            const owner = getGridWinner(grid);
            return owner === theme.xMarkerUrl ? "X" : owner ? "O" : isGridFull(grid) ? "draw" : null;
        });
        return { boards, mini };
    };
    const [initial] = useState(newGame);
    const [boards, setBoards] = useState<Grid3[]>(initial.boards);
    const [miniResults, setMiniResults] = useState<MetaResult[]>(initial.mini);
    const [activeBoard, setActiveBoard] = useState<number | null>(null);
    const [currentTurn, setCurrentTurn] = useState<"player" | "ai">("player");
    const [winner, setWinner] = useState<"X" | "O" | null>(null);
    const [isDraw, setIsDraw] = useState<boolean>(false);
    const [showResultPopup, setShowResultPopup] = useState<boolean>(false);
    const [score, setScore] = useState({ ai: 0, human: 0 });
    // Бустери: позиції перед ходами гравця, клітинка-підказка (поле * 9 + клітинка), номер партії.
    const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
    const [hintCell, setHintCell] = useState<number | null>(null);
    const [round, setRound] = useState(0);
    // Поточна партія для відкладених ходів бота: після рестарту старий хід не застосовується.
    const roundRef = useRef(round);
    roundRef.current = round;

    const playerMarker = theme.xMarkerUrl;
    const aiMarker = theme.oMarkerUrl;

    const isGameOver = winner !== null || isDraw;
    const roundCells = useMemo(() => boards.flat(2), [boards]);
    const roundSummary = useRoundSummary(roundCells, playerMarker);

    // Спільна логіка завершення ходу - викликається і для ходу гравця, і для ходу ШІ,
    // щоб не дублювати перевірку перемоги/нічиєї та визначення наступного активного поля.
    const finishMove = (
        boardsAfterMove: Grid3[],
        miniResultsBeforeMove: MetaResult[],
        boardIndex: number,
        row: number,
        col: number,
        mover: "player" | "ai"
    ) => {
        const miniGrid = boardsAfterMove[boardIndex];
        const miniWinnerMarker = getGridWinner(miniGrid);

        let miniResult: MetaResult = miniResultsBeforeMove[boardIndex];
        if (miniWinnerMarker === playerMarker) miniResult = "X";
        else if (miniWinnerMarker === aiMarker) miniResult = "O";
        else if (isGridFull(miniGrid)) miniResult = "draw";

        const updatedMiniResults = miniResultsBeforeMove.map((result, index) =>
            index === boardIndex ? miniResult : result
        );

        const metaWinnerMarker = getGridWinner(toMetaGrid(updatedMiniResults, playerMarker, aiMarker));
        const metaWinner: "X" | "O" | null =
            metaWinnerMarker === playerMarker ? "X" : metaWinnerMarker === aiMarker ? "O" : null;
        const metaDraw = !metaWinner && updatedMiniResults.every((result) => result !== null);

        // Наступний хід має бути в полі з таким же індексом, як клітинка щойного ходу.
        // Якщо те поле вже вирішене (виграно/нічия) - суперник обирає будь-яке відкрите поле.
        const targetIndex = row * 3 + col;
        const nextActiveBoard = updatedMiniResults[targetIndex] !== null ? null : targetIndex;

        setBoards(boardsAfterMove);
        playSound(mover === "player" ? "move" : "reply");
        setMiniResults(updatedMiniResults);

        if (metaWinner) {
            setWinner(metaWinner);
            setShowResultPopup(true);
            const result = metaWinner === "X" ? "win" : "lose";
            trackEvent("game_finished", { mode: "hard", result, moves: boardsAfterMove.reduce((n, g) => n + countMarker(g, playerMarker), 0), grid: ultimateGrid(updatedMiniResults) });
            setScore((s) => (result === "win" ? { ...s, human: s.human + 1 } : { ...s, ai: s.ai + 1 }));
            logGameResult("ai-hard", result);
            return;
        }

        if (metaDraw) {
            setIsDraw(true);
            setShowResultPopup(true);
            trackEvent("game_finished", { mode: "hard", result: "draw", moves: boardsAfterMove.reduce((n, g) => n + countMarker(g, playerMarker), 0), grid: ultimateGrid(updatedMiniResults) });
            logGameResult("ai-hard", "draw");
            return;
        }

        setActiveBoard(nextActiveBoard);

        if (mover === "player") aiReply(boardsAfterMove, updatedMiniResults, nextActiveBoard);
        else setCurrentTurn("player");
    };

    // Хід бота - у відповідь гравцю або першим у партії (випала монетка).
    const aiReply = (boardsNow: Grid3[], miniNow: MetaResult[], active: number | null) => {
        const startedRound = roundRef.current;
        setCurrentTurn("ai");
        setTimeout(() => {
            if (roundRef.current !== startedRound) return;
            const aiMove = pickAiMove(boardsNow, miniNow, active, playerMarker, aiMarker, getDifficulty());
            if (!aiMove) return;
            const [aiBoardIndex, aiRow, aiCol] = aiMove;

            const boardsAfterAiMove = boardsNow.map((mini, index) =>
                index === aiBoardIndex
                    ? mini.map((r, ri) => r.map((cell, ci) => (ri === aiRow && ci === aiCol ? aiMarker : cell)))
                    : mini
            );

            finishMove(boardsAfterAiMove, miniNow, aiBoardIndex, aiRow, aiCol, "ai");
        }, 500);
    };

    const handleCellClick = (boardIndex: number, row: number, col: number) => {
        if (!themeReady || isGameOver || currentTurn !== "player" || coin.tossing) return;
        if (miniResults[boardIndex] !== null) return;
        if (activeBoard !== null && activeBoard !== boardIndex) return;
        if (boards[boardIndex][row][col] !== null) return;

        const updatedBoards = boards.map((mini, index) =>
            index === boardIndex
                ? mini.map((r, ri) => r.map((cell, ci) => (ri === row && ci === col ? playerMarker : cell)))
                : mini
        );

        setUndoStack((stack) => [...stack, { boards, miniResults, activeBoard }]);
        setHintCell(null);
        finishMove(updatedBoards, miniResults, boardIndex, row, col, "player");
    };

    // Модифікатор "таймер": не встиг - випадковий дозволений хід у дозволеному полі.
    const modifier = effectiveModifier("difficult", modifierChoice);
    // Монетка "хто ходить першим" - на початку кожної звичайної партії (без виклику дня/кампанії й
    // новини); поки відкриті правила Ultimate - чекає.
    const freshBoard = !isGameOver && boards.every((grid) => grid.every((row) => row.every((cell) => cell === null)));
    const coin = useBotCoinToss(round, themeReady && !rules.open && (!getDailyRun() || getDailyRun()?.kind === "series") && !isEmbed() && freshBoard, () =>
        aiReply(boards, miniResults, null)
    );
    const timerLeft = useMoveTimer(
        modifier === "timer" && themeReady && !isGameOver && currentTurn === "player" && !coin.tossing,
        boards,
        TIMER_SECONDS,
        () => {
            const open = miniResults.flatMap((result, index) => (result === null ? [index] : []));
            const allowed = activeBoard !== null && miniResults[activeBoard] === null ? [activeBoard] : open;
            const options = allowed.flatMap((b) => boards[b].flat().flatMap((cell, i) => (cell === null ? [[b, i] as const] : [])));
            if (!options.length) return;
            const [b, i] = options[Math.floor(Math.random() * options.length)];
            handleCellClick(b, Math.floor(i / 3), i % 3);
        },
        round
    );

    const restartUltimateGame = () => {
        const fresh = newGame();
        setBoards(fresh.boards);
        setMiniResults(fresh.mini);
        setActiveBoard(null);
        setCurrentTurn("player");
        setWinner(null);
        setIsDraw(false);
        setShowResultPopup(false);
        setUndoStack([]);
        setHintCell(null);
        setRound((r) => r + 1);
        trackEvent("game_restart", { mode: "hard" });
    };

    // Бустер "Скасувати хід": позиція перед останнім ходом гравця (разом із відповіддю бота).
    const undoMove = () => {
        const last = undoStack[undoStack.length - 1];
        if (!last) return;
        setUndoStack((stack) => stack.slice(0, -1));
        setBoards(last.boards);
        setMiniResults(last.miniResults);
        setActiveBoard(last.activeBoard);
        setHintCell(null);
    };

    // Бустер "Підказка": хід, який зробив би Майстер на місці гравця (ролі в pickAiMove міняються
    // місцями - разом із позначками виграних малих полів).
    const showHint = () => {
        const swapped = miniResults.map((result): MetaResult => (result === "X" ? "O" : result === "O" ? "X" : result));
        const move = pickAiMove(boards, swapped, activeBoard, aiMarker, playerMarker, "master");
        setHintCell(move ? move[0] * 9 + move[1] * 3 + move[2] : null);
    };

    const statusText = isGameOver
        ? winner === "X" ? t("resultWin") : winner ? t(isEmbed() ? "quartyWins" : "resultLose") : t("resultDraw")
        : coin.tossing
        ? t("coinToss")
        : currentTurn === "ai"
        ? t(isEmbed() ? "quartyThinking" : "aiThinking")
        : activeBoard === null
        ? t("ultTurnAny")
        : t("ultTurnActive");

    // Три міні-поля переможної лінії на "великому" полі - підсвічуються після перемоги.
    const metaWinningBoards = winner ? winningIndexSet(toMetaGrid(miniResults, playerMarker, aiMarker), 3) : undefined;
    const playerTurn = !isGameOver && currentTurn === "player" && !coin.tossing;

    return (
        <>
            {/* Вікно результату. Закриття лише ховає його - дошка лишається заблокованою до рестарту. */}
            {(winner || isDraw) && showResultPopup && !hideResultPopup && (
                <ResultPopup
                    result={winner === "X" ? "win" : winner ? "lose" : "draw"}
                    summary={roundSummary}
                    onClose={() => setShowResultPopup(false)}
                    onRestart={restartUltimateGame}
                    onMenu={onMenu}
                    botStreak
                />
            )}

            {rules.open && <UltimateRulesModal onClose={rules.close} />}

            <GameScreen
                mode="difficult"
                onSetMode={setGameMode}
                onRestart={restartUltimateGame}
                onRoomReady={onRoomReady}
                onBeforeFriendOpen={onBeforeFriendOpen}
                score={score}
                humanName={humanName}
                status={statusText}
                myTurn={playerTurn}
                turnMarker={playerMarker}
                over={isGameOver}
                timer={modifier === "timer" ? timerLeft : null}
                onShowResult={() => setShowResultPopup(true)}
                overlay={
                    coin.toss && (
                        <CoinToss
                            key={coin.toss.round}
                            mine={!coin.toss.aiFirst}
                            myMarker={playerMarker}
                            opponentMarker={aiMarker}
                            caption={coin.toss.aiFirst ? t("coinBotFirst") : t("coinYouFirst")}
                            onDone={coin.finish}
                        />
                    )
                }
                boosters={{
                    canUndo: playerTurn && undoStack.length > 0,
                    canHint: playerTurn,
                    onUndo: undoMove,
                    onHint: showHint,
                    resetKey: round,
                }}
                board={
                    <UltimateBoardContainer $backgroundUrl={theme.backgroundUrl}>
                        {boards.map((miniGrid, boardIndex) => {
                            const result = miniResults[boardIndex];
                            const isActive =
                                !isGameOver &&
                                playerTurn &&
                                result === null &&
                                (activeBoard === null || activeBoard === boardIndex);

                            return (
                                <MiniBoardWrapper key={boardIndex} $isActive={isActive}>
                                    {miniGrid.flat().map((cell, cellIndex) => {
                                        const row = Math.floor(cellIndex / 3);
                                        const col = cellIndex % 3;
                                        return (
                                            <HintMiniCell
                                                key={cellIndex}
                                                $hint={hintCell === boardIndex * 9 + cellIndex}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleCellClick(boardIndex, row, col);
                                                }}
                                            >
                                                {cell && <GamePiece src={cell} />}
                                            </HintMiniCell>
                                        );
                                    })}
                                    {result && (
                                        <>
                                            <MiniBoardDimOverlay />
                                            <MiniBoardResultOverlay>
                                                {result === "draw" ? (
                                                    <MiniBoardDrawLabel>—</MiniBoardDrawLabel>
                                                ) : (
                                                    <WinningHighlight $active={metaWinningBoards?.has(boardIndex) ?? false}>
                                                        <img
                                                            src={result === "X" ? playerMarker : aiMarker}
                                                            alt={result}
                                                            style={{ width: "55%", height: "55%", objectFit: "contain" }}
                                                        />
                                                    </WinningHighlight>
                                                )}
                                            </MiniBoardResultOverlay>
                                        </>
                                    )}
                                </MiniBoardWrapper>
                            );
                        })}
                    </UltimateBoardContainer>
                }
            />
        </>
    );
};

export default DifficultTicTacToe;
