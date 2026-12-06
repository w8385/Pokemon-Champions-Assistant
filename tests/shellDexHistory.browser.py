"""Mounted Dex route restoration regression; call run_browser with browser_exec injected helpers."""
import time
from collections.abc import Callable
from typing import Protocol


class CdpHelper(Protocol):
    def __call__(self, method: str, **kwargs: bool) -> object: ...


def browser_dom(value: object, fields: tuple[str, ...]) -> dict[str, object]:
    if not isinstance(value, dict) or any(
        key not in value or not isinstance(value[key], str if key != 'results' else list)
        for key in fields
    ) or ('results' in fields and not all(isinstance(item, str) for item in value['results'])):
        raise TypeError(f'browser DOM result requires {fields} with string fields and string results')
    return value


def text_field(state: dict[str, object], key: str) -> str:
    value = state[key]
    if not isinstance(value, str):
        raise TypeError(f'browser DOM {key} must be a string')
    return value


def results_field(state: dict[str, object]) -> list[str]:
    value = state['results']
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise TypeError('browser DOM results must be a list of strings')
    return value


def run_browser(new_tab: Callable[[str], object], wait_for_load: Callable[[], object],
                js: Callable[[str], object], cdp: CdpHelper) -> None:
    for name, helper in (('new_tab', new_tab), ('wait_for_load', wait_for_load), ('js', js), ('cdp', cdp)):
        if not callable(helper):
            raise TypeError(f'browser helper {name} must be callable')

    base = 'http://localhost:5216/'
    route_a = '#/dex?dexTab=pokemon&q=pika&uq=pika&sel=pokemon%3Apikachu'
    route_b = '#/dex?dexTab=move&q=10%EB%A7%8C&uq=10%EB%A7%8C&sel=move%3A10%EB%A7%8C%EB%B3%BC%ED%8A%B8'
    new_tab(base + route_a)
    wait_for_load()
    time.sleep(.3)
    js('history.pushState(null,"",' + repr(route_a) + '); dispatchEvent(new PopStateEvent("popstate"))')
    time.sleep(.3)
    js('history.pushState(null,"",' + repr(route_b) + '); dispatchEvent(new PopStateEvent("popstate"))')
    time.sleep(.35)
    js('history.back()')
    time.sleep(.55)
    a = browser_dom(js('({hash:location.hash,input:document.querySelector(".dex-search-autocomplete input")?.value, detail:document.querySelector(".dex-detail-card")?.innerText || "", results:[...document.querySelectorAll(".dex-results-list .dex-result-item")].map(e=>e.innerText)})'), ('hash', 'input', 'detail', 'results'))
    assert 'dexTab=pokemon' in text_field(a, 'hash') and 'q=pika' in text_field(a, 'hash') and 'uq=pika' in text_field(a, 'hash'), a
    assert text_field(a, 'input') == 'pika' and 'Pikachu' in text_field(a, 'detail') and any('Pikachu' in x for x in results_field(a)), a
    js('history.forward()')
    time.sleep(.55)
    b = browser_dom(js('({hash:location.hash,input:document.querySelector(".dex-search-autocomplete input")?.value,detail:document.querySelector(".dex-detail-card")?.innerText || "",results:[...document.querySelectorAll(".dex-results-list .dex-result-item")].map(e=>e.innerText)})'), ('hash', 'input', 'detail', 'results'))
    assert 'dexTab=move' in text_field(b, 'hash') and 'q=10%EB%A7%8C' in text_field(b, 'hash') and text_field(b, 'input') == '10만' and '10만볼트' in text_field(b, 'detail') and any('10만볼트' in x for x in results_field(b)), b
    cdp('Page.reload', ignoreCache=True)
    wait_for_load()
    time.sleep(.35)
    reload_state = browser_dom(js('({hash:location.hash,input:document.querySelector(".dex-search-autocomplete input")?.value,detail:document.querySelector(".dex-detail-card")?.innerText || ""})'), ('hash', 'input', 'detail'))
    assert text_field(reload_state, 'input') == '10만' and 'dexTab=move' in text_field(reload_state, 'hash') and '10만볼트' in text_field(reload_state, 'detail'), reload_state
    print({'back': a, 'forward': b, 'reload': reload_state})


if __name__ == '__main__':
    raise SystemExit('Run in browser_exec: exec(open(path).read(), scope := {"__name__": "shell_dex_history"}); scope["run_browser"](new_tab, wait_for_load, js, cdp)')
