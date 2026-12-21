document.addEventListener('DOMContentLoaded', () => {
    // Initialize Lucide icons when available
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }

    // Populate dynamic copyright year elements
    const currentYear = String(new Date().getFullYear());
    document.querySelectorAll('[data-current-year]').forEach((el) => {
        el.textContent = currentYear;
    });

    // Scroll reveal animations
    const revealElements = document.querySelectorAll('.reveal-element');
    if (revealElements.length > 0) {
        if ('IntersectionObserver' in window) {
            const observer = new IntersectionObserver(
                (entries, obs) => {
                    entries.forEach((entry) => {
                        if (entry.isIntersecting) {
                            entry.target.classList.add('is-visible');
                            obs.unobserve(entry.target);
                        }
                    });
                },
                {
                    threshold: 0.1,
                    rootMargin: '0px 0px -40px 0px',
                }
            );

            revealElements.forEach((el) => {
                if (!el.classList.contains('is-visible')) {
                    observer.observe(el);
                }
            });
        } else {
            revealElements.forEach((el) => el.classList.add('is-visible'));
        }
    }

    // Optional mobile navigation menu toggle
    const menuToggle = document.querySelector('[data-mobile-menu-toggle]');
    const mobileMenu = document.querySelector('[data-mobile-menu]');
    if (menuToggle && mobileMenu) {
        menuToggle.addEventListener('click', () => {
            const isExpanded = menuToggle.getAttribute('aria-expanded') === 'true';
            const nextState = !isExpanded;
            menuToggle.setAttribute('aria-expanded', String(nextState));
            mobileMenu.classList.toggle('hidden', !nextState);
        });
    }

    // Optional scroll-to-top button
    const scrollToTopBtn = document.getElementById('scrollToTopBtn');
    if (scrollToTopBtn) {
        const updateScrollBtn = () => {
            const show = window.scrollY > 400;
            scrollToTopBtn.classList.toggle('opacity-0', !show);
            scrollToTopBtn.classList.toggle('pointer-events-none', !show);
        };

        window.addEventListener('scroll', updateScrollBtn, { passive: true });
        updateScrollBtn();

        scrollToTopBtn.addEventListener('click', () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }
});
