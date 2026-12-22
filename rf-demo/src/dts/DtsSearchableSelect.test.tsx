import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DtsSearchableSelect } from './DtsSearchableSelect'

describe('DtsSearchableSelect', () => {
  it('searches by label, selects with Enter, and clears the selected value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const options = [
      { key: 'HW001', label: '硬件问题' },
      { key: 'BIOS001', label: 'BIOS 软件' },
    ]

    const { rerender } = render(
      <DtsSearchableSelect value="" options={options} ariaLabel="问题根源对象" onChange={onChange} />,
    )

    await user.click(screen.getByRole('button', { name: /问题根源对象/ }))
    await user.type(screen.getByPlaceholderText('搜索选项…'), 'bios')
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /硬件问题/ })).toBeNull()
      expect(screen.getByRole('option', { name: 'BIOS 软件' })).toBeTruthy()
    })

    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('BIOS001')

    rerender(
      <DtsSearchableSelect value="BIOS001" options={options} ariaLabel="问题根源对象" onChange={onChange} />,
    )
    await user.click(screen.getByRole('button', { name: /问题根源对象/ }))
    await user.click(screen.getByRole('button', { name: '清空选择' }))
    expect(onChange).toHaveBeenLastCalledWith('')
  })
})
