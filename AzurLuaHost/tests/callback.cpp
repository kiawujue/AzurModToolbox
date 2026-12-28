#include "vm.hpp"
#include <iostream>

// Run in a separate process with an empty mods directory. No game is required.
static int slow_read(lua_State*) {
    Sleep(160);
    return 0;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 2;
    try {
        azml::VM vm{azml::fs::path(argv[1])};
        vm.start();
        lua_pushcfunction(vm.lua, slow_read);
        lua_setglobal(vm.lua, "slow_read");
        // Enough Lua work after the delay to exercise the old instruction hook.
        if (!vm.execute(R"(
            local original = __AZML_TICK
            calls = 0
            function __AZML_TICK(dt)
                original(dt)
                if calls == 0 then
                    slow_read()
                    local n = 0
                    for i = 1, 50000 do n = n + 1 end
                    assert(n == 50000)
                end
                calls = calls + 1
            end
        )", "@test/callback")) return 3;
        const auto start = GetTickCount64();
        vm.tick();
        const auto elapsed = GetTickCount64() - start;
        vm.tick();
        if (vm.failed || elapsed <= 100 || !vm.execute("assert(calls == 2)", "@test/next")) {
            std::cerr << "Tick interrupted after " << elapsed << " ms\n";
            return 4;
        }
        if (!vm.execute("slow_read(); for i=1,50000 do local n=i+1 end", "@test/execute"))
            return 5;
        if (vm.execute("error('expected test error')", "@test/error")) return 6;
        if (!vm.execute("assert(calls == 2)", "@test/recover")) return 7;
        std::cout << "OK: first tick " << elapsed << " ms, next tick completed, errors preserved\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
