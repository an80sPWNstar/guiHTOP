import QtQuick

Loader {
    id: card
    required property string skin
    required property var payload
    required property real viewportHeight
    property bool compact: false

    sourceComponent: {
        switch (skin) {
        case "bars": return bars
        case "gauges": return gauges
        case "corvette": return corvette
        }
        return null
    }

    Component { id: bars; BarsCard { compact: card.compact; payload: card.payload } }
    Component { id: gauges; GaugeCard { compact: card.compact; payload: card.payload } }
    Component {
        id: corvette
        C4Host { payload: card.payload; viewportHeight: card.viewportHeight; compact: card.compact }
    }
}
