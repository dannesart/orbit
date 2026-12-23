<template>
  <!--
    Orbit's one navigation indicator (Nuxt's own): a 2 px accent line along the top of the window while
    the next page is on its way, after 200 ms, so quick moves never flash it. The page you're leaving and
    the navigation stay where they are until the next page is ready; pages keep their own loading states.
    Its colour is the accent's class (main.css defines the accent once), so neither colour prop is used:
    `color` false and an empty `error-color` leave no inline background, also when a page fails. The page
    says what went wrong; this line only says Orbit is on its way. With reduced motion it doesn't grow:
    it simply shows (main.css).
  -->
  <NuxtLoadingIndicator :height="2" :throttle="200" :color="false" error-color="" class="bg-accent-600" />
  <NuxtPage />
</template>
