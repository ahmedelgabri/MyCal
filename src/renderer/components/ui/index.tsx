import { useSelector } from '@tanstack/react-store'
import { createElement, type ComponentType } from 'react'

import * as lyra from './lyra'
import * as mira from './mira'
import * as rhea from './rhea'
import { uiStyle } from './style'

/*
 * MyCal has shadcn's components in three styles, so the styles can be compared in the app (Settings,
 * Component style). A shadcn style is different source code, not a theme, which is why each has a folder.
 * The rest of the app imports from here and gets the component of the chosen style.
 *
 * Once one style is chosen, the other two folders and this file go, and imports point at the one left.
 */
const STYLES = { mira, lyra, rhea }

type Components = typeof mira

function styled<Name extends keyof Components>(name: Name): Components[Name] {
  function Styled(props: object): ReturnType<typeof createElement> {
    return createElement(STYLES[useSelector(uiStyle)][name] as ComponentType, props)
  }
  Styled.displayName = name
  // The three styles give a component the same props, so the type of one stands for all.
  return Styled as unknown as Components[Name]
}

export const Button = styled('Button')
export const Checkbox = styled('Checkbox')
export const Combobox = styled('Combobox')
export const ComboboxChip = styled('ComboboxChip')
export const ComboboxChips = styled('ComboboxChips')
export const ComboboxChipsInput = styled('ComboboxChipsInput')
export const ComboboxCollection = styled('ComboboxCollection')
export const ComboboxContent = styled('ComboboxContent')
export const ComboboxEmpty = styled('ComboboxEmpty')
export const ComboboxGroup = styled('ComboboxGroup')
export const ComboboxInput = styled('ComboboxInput')
export const ComboboxItem = styled('ComboboxItem')
export const ComboboxLabel = styled('ComboboxLabel')
export const ComboboxList = styled('ComboboxList')
export const ComboboxSeparator = styled('ComboboxSeparator')
export const ComboboxTrigger = styled('ComboboxTrigger')
export const ComboboxValue = styled('ComboboxValue')
export const Dialog = styled('Dialog')
export const DialogClose = styled('DialogClose')
export const DialogContent = styled('DialogContent')
export const DialogDescription = styled('DialogDescription')
export const DialogFooter = styled('DialogFooter')
export const DialogHeader = styled('DialogHeader')
export const DialogOverlay = styled('DialogOverlay')
export const DialogPortal = styled('DialogPortal')
export const DialogTitle = styled('DialogTitle')
export const DialogTrigger = styled('DialogTrigger')
export const DropdownMenu = styled('DropdownMenu')
export const DropdownMenuCheckboxItem = styled('DropdownMenuCheckboxItem')
export const DropdownMenuContent = styled('DropdownMenuContent')
export const DropdownMenuGroup = styled('DropdownMenuGroup')
export const DropdownMenuItem = styled('DropdownMenuItem')
export const DropdownMenuLabel = styled('DropdownMenuLabel')
export const DropdownMenuPortal = styled('DropdownMenuPortal')
export const DropdownMenuRadioGroup = styled('DropdownMenuRadioGroup')
export const DropdownMenuRadioItem = styled('DropdownMenuRadioItem')
export const DropdownMenuSeparator = styled('DropdownMenuSeparator')
export const DropdownMenuShortcut = styled('DropdownMenuShortcut')
export const DropdownMenuSub = styled('DropdownMenuSub')
export const DropdownMenuSubContent = styled('DropdownMenuSubContent')
export const DropdownMenuSubTrigger = styled('DropdownMenuSubTrigger')
export const DropdownMenuTrigger = styled('DropdownMenuTrigger')
export const InputGroup = styled('InputGroup')
export const InputGroupAddon = styled('InputGroupAddon')
export const InputGroupButton = styled('InputGroupButton')
export const InputGroupInput = styled('InputGroupInput')
export const InputGroupText = styled('InputGroupText')
export const InputGroupTextarea = styled('InputGroupTextarea')
export const Input = styled('Input')
export const Label = styled('Label')
export const Popover = styled('Popover')
export const PopoverContent = styled('PopoverContent')
export const PopoverDescription = styled('PopoverDescription')
export const PopoverHeader = styled('PopoverHeader')
export const PopoverTitle = styled('PopoverTitle')
export const PopoverTrigger = styled('PopoverTrigger')
export const RadioGroup = styled('RadioGroup')
export const RadioGroupItem = styled('RadioGroupItem')
export const Select = styled('Select')
export const SelectContent = styled('SelectContent')
export const SelectGroup = styled('SelectGroup')
export const SelectItem = styled('SelectItem')
export const SelectLabel = styled('SelectLabel')
export const SelectScrollDownButton = styled('SelectScrollDownButton')
export const SelectScrollUpButton = styled('SelectScrollUpButton')
export const SelectSeparator = styled('SelectSeparator')
export const SelectTrigger = styled('SelectTrigger')
export const SelectValue = styled('SelectValue')
export const Separator = styled('Separator')
export const Switch = styled('Switch')
export const Textarea = styled('Textarea')
export const Tooltip = styled('Tooltip')
export const TooltipContent = styled('TooltipContent')
export const TooltipProvider = styled('TooltipProvider')
export const TooltipTrigger = styled('TooltipTrigger')
