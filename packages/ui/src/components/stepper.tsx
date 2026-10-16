/**
 * Stepper, ported from DevClub UI (`@devclubnst/ui` registry, MIT). Changes: theme tokens instead
 * of fixed zinc colours (done = ink, current = accent ring), no Next.js directive.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { forwardRef, type KeyboardEvent } from 'react';

import { cn } from '../lib/cn.ts';

export interface StepperStep {
  id: string;
  title: string;
  description?: string;
}

export interface StepperProps {
  steps: StepperStep[];
  /** Index of the current step; `steps.length` means every step is done. */
  currentStep: number;
  /** Makes finished steps clickable (to go back); later steps stay disabled. */
  onStepChange?: (step: number) => void;
  disabled?: boolean;
  orientation?: 'auto' | 'horizontal' | 'vertical';
  showDescriptions?: boolean;
  animated?: boolean;
  className?: string;
  ariaLabel?: string;
}

const NAV_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
const ROW =
  '@md:group-data-[orientation=auto]/stepper:flex-col group-data-[orientation=horizontal]/stepper:flex-col @md:group-data-[orientation=auto]/stepper:gap-3 group-data-[orientation=horizontal]/stepper:gap-3';

function moveFocus(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || !NAV_KEYS.includes(event.key)) return;
  const buttons = Array.from(
    event.currentTarget
      .closest('ol')
      ?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
  );
  const index = buttons.indexOf(event.currentTarget);
  const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
  const target =
    event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (back ? -1 : 1);
  event.preventDefault();
  buttons[Math.max(0, Math.min(buttons.length - 1, target))]?.focus();
}

export const Stepper = forwardRef<HTMLElement, StepperProps>(function Stepper(
  {
    steps,
    currentStep,
    onStepChange,
    disabled = false,
    orientation = 'auto',
    showDescriptions = true,
    animated = true,
    className,
    ariaLabel = 'Progress',
  },
  ref,
) {
  const reduced = Boolean(useReducedMotion()) || !animated;
  const current = Number.isFinite(currentStep)
    ? Math.max(0, Math.min(steps.length, Math.trunc(currentStep)))
    : 0;
  const transition = reduced
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 32 };

  if (steps.length === 0) return null;

  return (
    <nav
      ref={ref}
      aria-label={ariaLabel}
      data-orientation={orientation}
      className={cn('@container group/stepper', className)}
    >
      <ol className="flex flex-col gap-6 @md:group-data-[orientation=auto]/stepper:flex-row @md:group-data-[orientation=auto]/stepper:gap-0 group-data-[orientation=horizontal]/stepper:flex-row group-data-[orientation=horizontal]/stepper:gap-0">
        {steps.map((step, index) => {
          const complete = index < current;
          const active = index === current;
          const contents = (
            <>
              <motion.span
                animate={{ scale: active && !reduced ? 1.06 : 1 }}
                transition={transition}
                className={cn(
                  'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold tabular-nums shadow-xs transition-colors',
                  complete
                    ? 'border-foreground bg-foreground text-background'
                    : active
                      ? 'border-primary bg-card text-primary ring-4 ring-primary/15'
                      : 'border-border bg-muted text-muted-foreground',
                )}
                aria-hidden="true"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {complete ? (
                    <motion.svg
                      key="check"
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill="none"
                      initial={{ opacity: reduced ? 1 : 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={transition}
                    >
                      <path
                        d="m5 12 4 4 10-10"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </motion.svg>
                  ) : (
                    <motion.span
                      key="number"
                      initial={{ opacity: 0, y: reduced ? 0 : 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: reduced ? 0 : -6 }}
                      transition={transition}
                    >
                      {index + 1}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.span>
              <span className="min-w-0 text-left @md:group-data-[orientation=auto]/stepper:text-center group-data-[orientation=horizontal]/stepper:text-center">
                <span
                  className={cn(
                    'block text-sm font-medium',
                    complete || active ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {step.title}
                </span>
                {showDescriptions && step.description !== undefined && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {step.description}
                  </span>
                )}
                <span className="sr-only">
                  {complete ? ', completed' : active ? ', current step' : ', upcoming'}
                </span>
              </span>
            </>
          );

          return (
            <li
              key={step.id}
              aria-current={active ? 'step' : undefined}
              className="relative min-w-0 @md:group-data-[orientation=auto]/stepper:flex-1 group-data-[orientation=horizontal]/stepper:flex-1"
            >
              {index < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute left-[calc(1.125rem-1px)] top-9 h-[calc(100%-0.75rem)] w-0.5 text-border @md:group-data-[orientation=auto]/stepper:left-[calc(50%+1.5rem)] @md:group-data-[orientation=auto]/stepper:top-[calc(1.125rem-1px)] @md:group-data-[orientation=auto]/stepper:h-0.5 @md:group-data-[orientation=auto]/stepper:w-[calc(100%-3rem)] group-data-[orientation=horizontal]/stepper:left-[calc(50%+1.5rem)] group-data-[orientation=horizontal]/stepper:top-[calc(1.125rem-1px)] group-data-[orientation=horizontal]/stepper:h-0.5 group-data-[orientation=horizontal]/stepper:w-[calc(100%-3rem)]"
                >
                  <motion.span
                    animate={{ opacity: complete ? 0 : 1 }}
                    initial={false}
                    transition={transition}
                    className="absolute inset-0 bg-[radial-gradient(circle,currentColor_1px,transparent_1.5px)] bg-size-[6px_6px] bg-center"
                  />
                  <motion.span
                    animate={{ opacity: complete ? 1 : 0 }}
                    initial={false}
                    transition={transition}
                    className="absolute inset-0 rounded-full bg-foreground"
                  />
                </span>
              )}
              {onStepChange === undefined ? (
                <div className={cn('relative flex items-center gap-3', ROW)}>{contents}</div>
              ) : (
                <button
                  type="button"
                  disabled={disabled || index > current}
                  onClick={() => {
                    onStepChange(index);
                  }}
                  onKeyDown={moveFocus}
                  className={cn(
                    'relative flex w-full items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background disabled:cursor-default',
                    ROW,
                  )}
                >
                  {contents}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
});

Stepper.displayName = 'Stepper';
