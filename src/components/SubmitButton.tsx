"use client"

import { useFormStatus } from "react-dom"
import { Button, ButtonProps } from "@/components/ui/Button"
import { Loader2 } from "lucide-react"

interface SubmitButtonProps extends ButtonProps {
  loadingText?: string;
  defaultText: string;
  isPending?: boolean;
}

export default function SubmitButton({
  loadingText = "CARICAMENTO...",
  defaultText,
  className,
  disabled,
  isPending = false,
  ...props
}: SubmitButtonProps) {
  const formStatus = useFormStatus()
  const pending = formStatus.pending || isPending

  return (
    <Button
      type="submit"
      disabled={pending || disabled}
      className={`relative ${className || ""}`}
      {...props}
    >
      {pending ? (
        <span className="text-sm md:text-base uppercase font-black tracking-wider flex items-center justify-center gap-1">
          <Loader2 className="w-4 h-4 animate-brutal-spin shrink-0" strokeWidth={3} />
          {loadingText}
        </span>
      ) : (
        defaultText
      )}
    </Button>
  )
}
