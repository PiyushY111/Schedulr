import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import { Login } from '../routes/auth/login.tsx';
import { Signup } from '../routes/auth/signup.tsx';
import { NotFound } from '../routes/not-found.tsx';
import { Dashboard } from '../routes/owner/dashboard.tsx';
import { Settings } from '../routes/owner/settings.tsx';
import { Profile } from '../routes/public/profile.tsx';

import { AuthLayout } from './layouts/auth-layout.tsx';
import { OwnerLayout } from './layouts/owner-layout.tsx';
import { PublicLayout } from './layouts/public-layout.tsx';
import { RootLayout } from './layouts/root-layout.tsx';
import { RouteError } from './route-error.tsx';

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      {
        index: true,
        element: <Navigate to="/app" replace />,
      },
      {
        path: 'auth',
        element: <AuthLayout />,
        errorElement: <RouteError />,
        children: [
          {
            path: 'login',
            element: <Login />,
          },
          {
            path: 'signup',
            element: <Signup />,
          },
        ],
      },
      {
        path: 'app',
        element: <OwnerLayout />,
        errorElement: <RouteError />,
        children: [
          {
            index: true,
            element: <Dashboard />,
          },
          {
            path: 'settings',
            element: <Settings />,
          },
        ],
      },
      {
        path: ':username',
        element: <PublicLayout />,
        errorElement: <RouteError />,
        children: [
          {
            index: true,
            element: <Profile />,
          },
        ],
      },
      {
        path: '*',
        element: <NotFound />,
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
