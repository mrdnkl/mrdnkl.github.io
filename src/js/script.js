"use strict";
/*
(function() => {
  document.addEventListener("DOMContentLoaded", function () {
    // Dark Mode Toggle Button
    const toggleBtn = document.querySelector("#button-switch");

    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        document.documentElement.classList.toggle("dark");
        const isDark = document.documentElement.classList.contains("dark");
        localStorage.setItem("theme", isDark ? "dark" : "light");
      });
    }

    // Time Now
  const clockEl = document.getElementById("githubUpdateTime");
  const days = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday"
  ];

  function updateCurrentTime() {
    if (!clockEl) return;

    const now = new Date();
    const dayName = days[now.getDay()];
    const day = String(now.getDate()).padStart(2, "0");
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const year = now.getFullYear();
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    const seconds = String(now.getSeconds()).padStart(2, "0");

    clockEl.textContent = `${dayName}, ${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
  }

  updateCurrentTime();
  setInterval(updateCurrentTime, 1000);
    
    // Burger Menus (with Scroll Lock)
    const burger = document.querySelectorAll("#navbar-burger");
    const menu = document.querySelectorAll("#navbar-menu");
    const close = document.querySelectorAll("#navbar-close");
    const backdrop = document.querySelectorAll("#navbar-backdrop");
    const page = [document.documentElement, document.body];

    const toggleMenu = () => {
      menu.forEach((el) => {
        const isHidden = el.classList.toggle("hidden");
        page.forEach((p) => p.classList.toggle("overflow-hidden", !isHidden));
      });
    };

    burger.forEach((el) => el.addEventListener("click", toggleMenu));
    close.forEach((el) => el.addEventListener("click", toggleMenu));
    backdrop.forEach((el) => el.addEventListener("click", toggleMenu));

    // Service Submenu Toggle
    const serviceBtn = document.querySelector("#service-dropdown-btn");
    const serviceSubmenu = document.querySelector("#service-submenu");
    const serviceChevron = document.querySelector("#service-chevron");

    if (serviceBtn && serviceSubmenu) {
      serviceBtn.addEventListener("click", () => {
        const isHidden = serviceSubmenu.classList.toggle("hidden");
        serviceBtn.setAttribute("aria-expanded", String(!isHidden));
        if (serviceChevron) {
          serviceChevron.classList.toggle("rotate-180");
        }
      });
    }
  });
})();
*/

(function(){
document.addEventListener("DOMContentLoaded", function () {
  // Dark Mode Toggle Button
  const toggleBtn = document.querySelector("#button-switch");

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      document.documentElement.classList.toggle("dark");
      const isDark = document.documentElement.classList.contains("dark");
      localStorage.setItem("theme", isDark ? "dark" : "light");
    });
  }
  
  // Time Now
  const clockEl = document.getElementById("githubUpdateTime");
  const days = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday"
  ];

  function updateCurrentTime() {
    if (!clockEl) return;

    const now = new Date();
    const dayName = days[now.getDay()];
    const day = String(now.getDate()).padStart(2, "0");
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const year = now.getFullYear();
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    const seconds = String(now.getSeconds()).padStart(2, "0");

    clockEl.textContent = `${dayName}, ${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
  }

  updateCurrentTime();
  setInterval(updateCurrentTime, 1000);

  // Burger Menus
  const burger = document.querySelectorAll("#navbar-burger");
  const menu = document.querySelectorAll("#navbar-menu");
  const close = document.querySelectorAll("#navbar-close");
  const backdrop = document.querySelectorAll("#navbar-backdrop");

  const toggleMenu = () => {
    menu.forEach((el) => el.classList.toggle("hidden"));
  };

  burger.forEach((el) => el.addEventListener("click", toggleMenu));
  close.forEach((el) => el.addEventListener("click", toggleMenu));
  backdrop.forEach((el) => el.addEventListener("click", toggleMenu));

  // Service Submenu Toggle
  const serviceBtn = document.querySelector("#service-dropdown-btn");
  const serviceSubmenu = document.querySelector("#service-submenu");
  const serviceChevron = document.querySelector("#service-chevron");

  if (serviceBtn && serviceSubmenu) {
    serviceBtn.addEventListener("click", () => {
      const isHidden = serviceSubmenu.classList.toggle("hidden");
      serviceBtn.setAttribute("aria-expanded", String(!isHidden));
      if (serviceChevron) {
        serviceChevron.classList.toggle("rotate-180");
      }
    });
  }
});
})();

(function(){
window.addEventListener("load", () => {
  setTimeout(() => {
    initLoaderAnimation();
  }, 100);
});
  
function initLoaderAnimation() {
  const loader = document.getElementById("loader");
  const loaderPercent = document.getElementById("loaderPercent");
  if (!loader || !loaderPercent) return;

  let progress = 0;
  const progressInterval = setInterval(() => {
    progress += Math.random() * 10;
    if (progress >= 100) {
      progress = 100;
      clearInterval(progressInterval);
      setTimeout(() => {
        if (typeof anime !== "undefined") {
          anime({
            targets: loader,
            opacity: [1, 0],
            duration: 600,
            easing: "easeInOutQuad",
            complete: () => {
              loader.classList.add("hidden");
            }
          });
        } else {
          loader.classList.add("hidden");
        }
      }, 300);
    }
    if (loaderPercent) {
      loaderPercent.textContent = Math.floor(progress) + "%";
    }
  }, 100);
}

function generateParticles() {
  const particlesContainer = document.getElementById("particles");
  if (!particlesContainer) return;

  const codeSymbols = [
    "1","M",
    "2","U",
    "3","R",
    "4","I",
    "5","D",
    "6","N",
    "7","A",
    "8","K",
    "9","A",
    "0","L", 
    "¥","€",
    "$","£",
    "+","-",
    "?","!",
    ":","&",
    "*","%",
    "=","#",
    "×","@"
  ];
  const particleCount = 20;

  for (let i = 0; i < particleCount; i++) {
    const particle = document.createElement("div");
    particle.className = "particle";
    particle.textContent =
      codeSymbols[Math.floor(Math.random() * codeSymbols.length)];
    particle.style.left = Math.random() * 100 + "%";
    particle.style.animationDelay = Math.random() * 15 + "s";
    particle.style.animationDuration = 10 + Math.random() * 10 + "s";
    particlesContainer.appendChild(particle);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  generateParticles();
});
})();
