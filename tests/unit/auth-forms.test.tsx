import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRoutesStub } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { gqlAnonymous } from '~/lib/gql.server'
import Login, { action as loginAction } from '~/routes/login'
import Register, { action as registerAction } from '~/routes/register'

// The real route components and actions, run through the router, so a HeroUI
// bump that breaks the fields' names, native validation or the button fails here.
const forms = [
    { name: 'login', path: '/login', Component: Login, action: loginAction, label: 'Log in' },
    {
        name: 'register',
        path: '/register',
        Component: Register,
        action: registerAction,
        label: 'Register',
    },
] as const

function renderForm(form: (typeof forms)[number], action: (args: never) => unknown) {
    const Stub = createRoutesStub([
        {
            path: form.path,
            Component: form.Component as never,
            loader: () => ({ redirectTo: '/teams' }),
            action: action as never,
        },
        { path: '/teams', Component: () => <p>Teams page</p> },
    ])
    render(<Stub initialEntries={[form.path]} />)
    return screen.findByRole('button', { name: form.label })
}

describe.each(forms)('$name form', (form) => {
    it('posts the email, password and redirectTo, then follows the redirect', async () => {
        vi.mocked(gqlAnonymous).mockClear()
        vi.mocked(gqlAnonymous).mockResolvedValueOnce({
            [form.name]: { accessToken: 'a', refreshToken: 'r', accessTokenExpiresAt: '2030' },
        })
        let posted: FormData | undefined
        const submit = await renderForm(form, async (args: { request: Request }) => {
            posted = await args.request.clone().formData()
            return form.action(args as never)
        })
        await userEvent.type(screen.getByLabelText('Email'), 'A@B.example')
        await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
        await userEvent.click(submit)

        expect(await screen.findByText('Teams page')).toBeInTheDocument()
        expect(Object.fromEntries(posted!)).toEqual({
            redirectTo: '/teams',
            email: 'A@B.example',
            password: 'correct horse battery',
        })
        expect(vi.mocked(gqlAnonymous).mock.calls[0][1]).toEqual({
            email: 'a@b.example',
            password: 'correct horse battery',
        })
    })

    it('blocks an empty submit in the browser', async () => {
        const action = vi.fn()
        const submit = await renderForm(form, action)
        await userEvent.click(submit)
        expect(screen.getByLabelText('Email')).toBeInvalid()
        expect(screen.getByLabelText('Password')).toBeInvalid()
        expect(action).not.toHaveBeenCalled()
    })

    // jsdom has no minlength check and passes `a@b` as an email, so these reach
    // the action and show that its errors render.
    it.each([
        ['a@b', 'correct horse battery', 'Enter a valid email'],
        ['a@b.example', 'short', 'Password must be at least 8 characters'],
    ])("shows the server's error for %s / %s", async (email, password, error) => {
        const submit = await renderForm(form, form.action)
        await userEvent.type(screen.getByLabelText('Email'), email)
        await userEvent.type(screen.getByLabelText('Password'), password)
        await userEvent.click(submit)
        expect(await screen.findByRole('alert')).toHaveTextContent(error)
        expect(submit).toBeEnabled()
    })

    it('disables the submit while the request is pending', async () => {
        let finish!: (v: unknown) => void
        const submit = await renderForm(form, () => new Promise((r) => (finish = r)))
        await userEvent.type(screen.getByLabelText('Email'), 'a@b.example')
        await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
        await userEvent.click(submit)
        expect(submit).toBeDisabled()
        finish({ error: 'Invalid email or password', redirectTo: '/teams' })
        expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')
        expect(submit).toBeEnabled()
    })
})
