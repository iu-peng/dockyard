import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** 合并 className，后写的 Tailwind 工具类覆盖先写的同名类。 */
export function cn(...inputs: Parameters<typeof clsx>) {
  return twMerge(clsx(inputs))
}
