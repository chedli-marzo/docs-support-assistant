import * as React from "react"
import { cn } from "cn"
import { Slot } from "radix-ui"

function Badge({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-sm bg-accent px-2 py-1 text-sm font-medium text-accent-foreground [a&]:hover:underline",
        className
      )}
      {...props}
    />
  )
}

export { Badge }
