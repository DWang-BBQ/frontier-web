import { createContext } from 'react'
import type { WorkbenchTask } from './data'

export const TaskContext = createContext<readonly WorkbenchTask[]>([])
